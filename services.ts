/**
 * Serviços transversais: estado das integrações, notificações, envio de e-mail/SMS,
 * auditoria, subscrições, configurações e armazenamento de ficheiros.
 */
import { db } from "@/db";
import {
  auditLogs,
  notifications,
  outbox,
  profiles,
  subscriptions,
  systemSettings,
  uploads,
  users,
  verificationCodes,
} from "@/db/schema";
import { and, desc, eq, gt, lt, or, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { generateCode, sha256 } from "@/lib/crypto";
import { INTEGRATIONS, PLANS, PAYMENT_PROVIDERS, type PlanKey } from "@/lib/constants";

// ───────────────────────────── Integrações ─────────────────────────────────

export interface IntegrationState {
  key: string;
  label: string;
  configured: boolean;
  missing: string[];
  docs: string;
}

function has(name: string): boolean {
  const v = process.env[name];
  return Boolean(v && v.trim().length > 0);
}

export function aiConfigured(): boolean {
  const provider = (process.env.AI_PROVIDER || "openai").toLowerCase();
  return provider !== "none" && has("OPENAI_API_KEY");
}

export function webSearchConfigured(): boolean {
  const p = (process.env.WEB_SEARCH_PROVIDER || "tavily").toLowerCase();
  return p !== "none" && has("TAVILY_API_KEY");
}

export function emailConfigured(): boolean {
  return has("SMTP_HOST") && has("SMTP_FROM");
}

export function smsConfigured(): boolean {
  return has("SMS_API_BASE_URL") && has("SMS_API_KEY");
}

export function paymentProviderConfigured(provider: string): boolean {
  const key = provider.toUpperCase();
  return has(`${key}_API_BASE_URL`) && has(`${key}_API_KEY`) && has(`${key}_WEBHOOK_SECRET`);
}

export function integrationStatus(): IntegrationState[] {
  const check = (key: keyof typeof INTEGRATIONS, configured: boolean): IntegrationState => {
    const def = INTEGRATIONS[key];
    return {
      key,
      label: def.label,
      configured,
      missing: configured ? [] : [...def.envVars].filter((v) => !has(v)),
      docs: def.docs,
    };
  };
  return [
    check("ai", aiConfigured()),
    check("embeddings", aiConfigured()),
    check("vision", aiConfigured()),
    check("webSearch", webSearchConfigured()),
    check("email", emailConfigured()),
    check("sms", smsConfigured()),
    check("payments", Object.keys(PAYMENT_PROVIDERS).some(paymentProviderConfigured)),
  ];
}

/**
 * Caixa de saída de desenvolvimento: só está activa quando o provedor real não está
 * configurado e o administrador não a desactivou (EDUCA_DEV_OUTBOX=false).
 */
export function devOutboxEnabled(channel: "email" | "sms"): boolean {
  if (process.env.EDUCA_DEV_OUTBOX === "false") return false;
  return channel === "email" ? !emailConfigured() : !smsConfigured();
}

// ─────────────────────────────── Auditoria ─────────────────────────────────

export async function audit(params: {
  actorId?: number | null;
  actorRole?: string | null;
  action: string;
  targetType?: string;
  targetId?: string | number;
  details?: Record<string, unknown>;
  ip?: string;
}): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      actorId: params.actorId ?? null,
      actorRole: params.actorRole ?? null,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId !== undefined ? String(params.targetId) : null,
      details: params.details ?? {},
      ip: params.ip ?? null,
    });
  } catch (e) {
    console.error("[audit] falha ao registar", e);
  }
}

// ──────────────────────────── E-mail e SMS ─────────────────────────────────

export async function sendEmail(
  to: string,
  subject: string,
  body: string,
  meta: { userId?: number; purpose: string },
): Promise<"sent" | "not_configured" | "failed"> {
  let status: "sent" | "not_configured" | "failed" = "not_configured";
  if (emailConfigured()) {
    try {
      const nodemailer = (await import("nodemailer")).default;
      const port = Number(process.env.SMTP_PORT || 587);
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: port === 465,
        auth:
          process.env.SMTP_USER && process.env.SMTP_PASS
            ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
            : undefined,
      });
      await transporter.sendMail({
        from: process.env.SMTP_FROM,
        to,
        subject,
        text: body,
      });
      status = "sent";
    } catch (e) {
      console.error("[email] falha no envio", e);
      status = "failed";
    }
  }
  await db.insert(outbox).values({
    userId: meta.userId ?? null,
    channel: "email",
    target: to,
    subject,
    body,
    purpose: meta.purpose,
    providerStatus: status,
  });
  return status;
}

/** Adaptador SMS genérico (HTTP). O formato exacto deve ser confirmado com o fornecedor. */
export async function sendSms(
  to: string,
  body: string,
  meta: { userId?: number; purpose: string },
): Promise<"sent" | "not_configured" | "failed"> {
  let status: "sent" | "not_configured" | "failed" = "not_configured";
  if (smsConfigured()) {
    try {
      const res = await fetch(process.env.SMS_API_BASE_URL as string, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.SMS_API_KEY}`,
        },
        body: JSON.stringify({ to, message: body, sender: process.env.SMS_SENDER || "EDUCA MOZ" }),
      });
      status = res.ok ? "sent" : "failed";
      if (!res.ok) console.error("[sms] resposta do provedor", res.status, await res.text().catch(() => ""));
    } catch (e) {
      console.error("[sms] falha no envio", e);
      status = "failed";
    }
  }
  await db.insert(outbox).values({
    userId: meta.userId ?? null,
    channel: "sms",
    target: to,
    body,
    purpose: meta.purpose,
    providerStatus: status,
  });
  return status;
}

// ──────────────────────────── Notificações ─────────────────────────────────

export async function notify(params: {
  userId: number;
  type: string;
  title: string;
  body: string;
  link?: string;
  essential?: boolean;
  email?: string | null;
}): Promise<void> {
  const essential = params.essential ?? false;
  let emailStatus: "sent" | "not_configured" | "failed" | "skipped" = "skipped";
  try {
    const [profile] = await db.select().from(profiles).where(eq(profiles.userId, params.userId)).limit(1);
    const wantsEmail = essential || profile?.notifPrefs?.emailNonEssential !== false;
    if (params.email && wantsEmail) {
      emailStatus = await sendEmail(params.email, `EDUCA MOZ — ${params.title}`, params.body, {
        userId: params.userId,
        purpose: `notificacao:${params.type}`,
      });
    }
  } catch (e) {
    console.error("[notify] falha no e-mail", e);
    emailStatus = "failed";
  }
  await db.insert(notifications).values({
    userId: params.userId,
    type: params.type,
    title: params.title,
    body: params.body,
    link: params.link ?? null,
    essential,
    emailStatus,
  });
}

// ─────────────────────── Códigos de verificação ────────────────────────────

export async function issueVerificationCode(params: {
  userId: number;
  channel: "email" | "sms";
  target: string;
  purpose: "verify_email" | "verify_phone" | "reset_password";
}): Promise<{ status: "sent" | "not_configured" | "failed"; devCode?: string }> {
  const code = generateCode(6);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
  await db.insert(verificationCodes).values({
    userId: params.userId,
    channel: params.channel,
    target: params.target,
    purpose: params.purpose,
    codeHash: sha256(code),
    expiresAt,
  });
  const text = `EDUCA MOZ: o teu código de confirmação é ${code}. Expira em 15 minutos. Nunca partilhes este código.`;
  const status =
    params.channel === "email"
      ? await sendEmail(params.target, "EDUCA MOZ — código de confirmação", text, {
          userId: params.userId,
          purpose: params.purpose,
        })
      : await sendSms(params.target, text, { userId: params.userId, purpose: params.purpose });
  return devOutboxEnabled(params.channel) ? { status, devCode: code } : { status };
}

export async function consumeVerificationCode(params: {
  channel: "email" | "sms";
  target: string;
  purpose: string;
  code: string;
}): Promise<number | null> {
  const hash = sha256(params.code);
  const rows = await db
    .select()
    .from(verificationCodes)
    .where(
      and(
        eq(verificationCodes.channel, params.channel),
        eq(verificationCodes.target, params.target),
        eq(verificationCodes.purpose, params.purpose),
        eq(verificationCodes.codeHash, hash),
      ),
    )
    .orderBy(desc(verificationCodes.createdAt))
    .limit(1);
  const row = rows[0];
  if (!row) {
    // contar tentativa falhada no código mais recente
    const [latest] = await db
      .select()
      .from(verificationCodes)
      .where(
        and(
          eq(verificationCodes.channel, params.channel),
          eq(verificationCodes.target, params.target),
          eq(verificationCodes.purpose, params.purpose),
        ),
      )
      .orderBy(desc(verificationCodes.createdAt))
      .limit(1);
    if (latest) {
      await db
        .update(verificationCodes)
        .set({ attempts: latest.attempts + 1 })
        .where(eq(verificationCodes.id, latest.id));
      if (latest.attempts + 1 >= 5) {
        await db
          .update(verificationCodes)
          .set({ consumedAt: new Date() })
          .where(eq(verificationCodes.id, latest.id));
      }
    }
    return null;
  }
  if (row.consumedAt || row.expiresAt < new Date() || row.attempts >= 5) return null;
  await db.update(verificationCodes).set({ consumedAt: new Date() }).where(eq(verificationCodes.id, row.id));
  return row.userId;
}

// ──────────────────────────── Subscrições ──────────────────────────────────

/** Expira subscrições whose endsAt já passou. Executado em cada pedido autenticado. */
export async function expireSubscriptions(userId: number): Promise<void> {
  const now = new Date();
  const expired = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.userId, userId), eq(subscriptions.status, "active"), lt(subscriptions.endsAt, now)));
  for (const sub of expired) {
    await db.update(subscriptions).set({ status: "expired" }).where(eq(subscriptions.id, sub.id));
    const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    await notify({
      userId,
      type: "subscricao_expirada",
      title: "A tua subscrição terminou",
      body: "O acesso às funcionalidades exclusivas foi bloqueado. Podes escolher um novo plano quando quiseres.",
      link: "/subscricao",
      essential: true,
      email: u?.email ?? null,
    });
    await audit({
      actorId: userId,
      action: "subscricao_expirada",
      targetType: "subscription",
      targetId: sub.id,
      details: { plan: sub.plan },
    });
  }
}

export async function getActiveSubscription(userId: number) {
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.userId, userId),
        eq(subscriptions.status, "active"),
        or(gt(subscriptions.endsAt, new Date()), sql`${subscriptions.endsAt} IS NULL`),
      ),
    )
    .orderBy(desc(subscriptions.endsAt))
    .limit(1);
  return sub ?? null;
}

export async function activateSubscription(params: {
  userId: number;
  plan: PlanKey;
  paymentId?: number | null;
  isDemo?: boolean;
  grantedBy?: number | null;
  grantReason?: string | null;
}): Promise<{ id: number; endsAt: Date }> {
  const plan = PLANS[params.plan];
  if (!plan) throw new Error("Plano inválido");
  const current = await getActiveSubscription(params.userId);
  const start = current?.endsAt && current.endsAt > new Date() ? current.endsAt : new Date();
  const endsAt = new Date(start.getTime() + plan.durationHours * 3600 * 1000);
  const [created] = await db
    .insert(subscriptions)
    .values({
      userId: params.userId,
      plan: plan.key,
      priceMtn: plan.priceMtn,
      status: "active",
      startsAt: start,
      endsAt,
      paymentId: params.paymentId ?? null,
      isDemo: params.isDemo ?? false,
      grantedBy: params.grantedBy ?? null,
      grantReason: params.grantReason ?? null,
    })
    .returning();
  const [u] = await db.select().from(users).where(eq(users.id, params.userId)).limit(1);
  await notify({
    userId: params.userId,
    type: "subscricao_activada",
    title: `Subscrição activada — ${plan.name}`,
    body: `O teu acesso às funcionalidades exclusivas é válido até ${endsAt.toLocaleString("pt-MZ")}. Não existe renovação automática.`,
    link: "/subscricao",
    essential: true,
    email: u?.email ?? null,
  });
  return { id: created.id, endsAt };
}

// ──────────────────────────── Configurações ────────────────────────────────

export async function getSetting<T extends Record<string, unknown>>(
  key: string,
  fallback: T,
): Promise<T> {
  const [row] = await db.select().from(systemSettings).where(eq(systemSettings.key, key)).limit(1);
  if (!row) return fallback;
  return { ...fallback, ...(row.value as T) };
}

export async function setSetting(key: string, value: Record<string, unknown>, userId?: number): Promise<void> {
  await db
    .insert(systemSettings)
    .values({ key, value, updatedBy: userId ?? null })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: { value, updatedBy: userId ?? null, updatedAt: new Date() },
    });
}

// ──────────────────────── Armazenamento de ficheiros ───────────────────────

const STORAGE_ROOT = process.env.EDUCA_STORAGE_DIR || path.join(process.cwd(), "storage");
const UPLOAD_DIR = path.join(STORAGE_ROOT, "uploads");

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

const ALLOWED_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "text/plain",
  "text/markdown",
]);

export async function saveUpload(params: {
  ownerId: number;
  purpose: string;
  fileName: string;
  mime: string;
  buffer: Buffer;
  visibility?: "private" | "community" | "admin";
}) {
  if (!ALLOWED_MIME.has(params.mime)) throw new Error("Tipo de ficheiro não permitido");
  if (params.buffer.byteLength > MAX_UPLOAD_BYTES) throw new Error("Ficheiro demasiado grande (máx. 15 MB)");
  await mkdir(UPLOAD_DIR, { recursive: true });
  const safe = params.fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
  const storagePath = path.join(UPLOAD_DIR, `${randomBytes(8).toString("hex")}-${safe}`);
  await writeFile(storagePath, params.buffer);
  const [row] = await db
    .insert(uploads)
    .values({
      ownerId: params.ownerId,
      purpose: params.purpose,
      fileName: params.fileName,
      mime: params.mime,
      size: params.buffer.byteLength,
      storagePath,
      visibility: params.visibility ?? "private",
    })
    .returning();
  return row;
}

export async function readUpload(id: number) {
  const [row] = await db.select().from(uploads).where(eq(uploads.id, id)).limit(1);
  if (!row) return null;
  try {
    const buffer = await readFile(row.storagePath);
    return { row, buffer };
  } catch {
    return null;
  }
}
