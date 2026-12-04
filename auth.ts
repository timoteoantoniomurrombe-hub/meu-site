/** Autenticação: registo (e-mail/telemóvel), verificação, sessão, recuperação. */
import { db } from "@/db";
import { profiles, sessions, users } from "@/db/schema";
import { and, eq, or } from "drizzle-orm";
import { randomToken, hashPassword, sha256, verifyPassword } from "@/lib/crypto";
import { DEMO_ACCOUNTS } from "@/lib/constants";
import {
  forgotSchema,
  loginSchema,
  registerEmailSchema,
  registerPhoneSchema,
  resendSchema,
  resetSchema,
  verifySchema,
} from "@/lib/validation";
import { ApiError, SESSION_COOKIE, SESSION_TTL_DAYS, getSessionUserByToken, type Ctx } from "../http";
import { audit, consumeVerificationCode, issueVerificationCode, notify } from "../services";
import { isMinorAgeGroup } from "../helpers";

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

async function createSession(c: Ctx, userId: number): Promise<string> {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 3600 * 1000);
  await db.insert(sessions).values({
    userId,
    tokenHash: sha256(token),
    userAgent: c.req.headers.get("user-agent")?.slice(0, 250) ?? null,
    ip: c.ip,
    expiresAt,
  });
  c.setCookie?.(SESSION_COOKIE, token, SESSION_TTL_DAYS * 24 * 3600);
  return token;
}

function normalizeIdentifier(identifier: string): { email: string | null; phone: string | null } {
  const v = identifier.trim().toLowerCase();
  if (v.includes("@")) return { email: v, phone: null };
  const digits = v.replace(/[\s\-()]/g, "").replace(/^\+?258/, "");
  return { email: null, phone: `+258${digits}` };
}

async function register(
  c: Ctx,
  data: {
    fullName: string;
    email?: string;
    phone?: string;
    password: string;
    ageGroup?: string;
    guardianEmail?: string;
  },
  channel: "email" | "sms",
) {
  if (data.email) {
    const [exists] = await db.select().from(users).where(eq(users.email, data.email)).limit(1);
    if (exists) throw new ApiError(409, "Já existe uma conta com este e-mail", "conta_existente");
  }
  if (data.phone) {
    const [exists] = await db.select().from(users).where(eq(users.phone, data.phone)).limit(1);
    if (exists) throw new ApiError(409, "Já existe uma conta com este número", "conta_existente");
  }
  const passwordHash = await hashPassword(data.password);
  const [user] = await db
    .insert(users)
    .values({
      email: data.email ?? null,
      phone: data.phone ?? null,
      passwordHash,
      role: "student",
    })
    .returning();
  const isMinor = isMinorAgeGroup(data.ageGroup);
  await db.insert(profiles).values({
    userId: user.id,
    fullName: data.fullName,
    ageGroup: data.ageGroup ?? null,
    isMinor,
    guardianEmail: data.guardianEmail || null,
    guardianConsent: Boolean(data.guardianEmail),
  });
  const target = (channel === "email" ? data.email : data.phone) as string;
  const result = await issueVerificationCode({
    userId: user.id,
    channel,
    target,
    purpose: channel === "email" ? "verify_email" : "verify_phone",
  });
  await audit({ actorId: user.id, action: "registo", targetType: "user", targetId: user.id, details: { channel }, ip: c.ip });
  return {
    ok: true,
    channel,
    target,
    delivery: result.status,
    devCode: result.devCode ?? null,
    message:
      result.status === "sent"
        ? `Enviámos um código de 6 dígitos para ${target}.`
        : "O provedor de envio não está configurado. O código foi registado na caixa de saída de desenvolvimento.",
  };
}

export const authRoutes = [
  {
    method: "POST" as const,
    path: "/auth/register/email",
    rate: { limit: 8, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const data = registerEmailSchema.parse(c.body);
      return register(c, data, "email");
    },
  },
  {
    method: "POST" as const,
    path: "/auth/register/phone",
    rate: { limit: 8, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const data = registerPhoneSchema.parse(c.body);
      return register(c, data, "sms");
    },
  },
  {
    method: "POST" as const,
    path: "/auth/login",
    rate: { limit: 10, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const data = loginSchema.parse(c.body);
      const { email, phone } = normalizeIdentifier(data.identifier);
      const [user] = await db
        .select()
        .from(users)
        .where(email ? eq(users.email, email) : eq(users.phone, phone as string))
        .limit(1);
      if (!user || user.status !== "active") {
        throw new ApiError(401, "Credenciais incorrectas", "credenciais");
      }
      if (user.lockedUntil && user.lockedUntil > new Date()) {
        throw new ApiError(
          423,
          `Conta temporariamente bloqueada por tentativas falhadas. Tenta novamente após ${user.lockedUntil.toLocaleTimeString("pt-MZ")}.`,
          "bloqueado",
        );
      }
      const valid = await verifyPassword(data.password, user.passwordHash);
      if (!valid) {
        const attempts = user.failedAttempts + 1;
        await db
          .update(users)
          .set({
            failedAttempts: attempts,
            lockedUntil: attempts >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
          })
          .where(eq(users.id, user.id));
        await audit({ actorId: user.id, action: "login_falhado", targetType: "user", targetId: user.id, details: { attempts }, ip: c.ip });
        throw new ApiError(401, "Credenciais incorrectas", "credenciais");
      }
      await db.update(users).set({ failedAttempts: 0, lockedUntil: null }).where(eq(users.id, user.id));
      const token = await createSession(c, user.id);
      await audit({ actorId: user.id, actorRole: user.role, action: "login", targetType: "user", targetId: user.id, ip: c.ip });
      return {
        ok: true,
        needsVerification: !user.emailVerified && !user.phoneVerified,
        user: await getSessionUserByToken(token),
      };
    },
  },
  {
    method: "POST" as const,
    path: "/auth/demo",
    rate: { limit: 20, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const role = (c.body?.role ?? "student") as keyof typeof DEMO_ACCOUNTS;
      const account = DEMO_ACCOUNTS[role];
      if (!account) throw new ApiError(400, "Conta de demonstração desconhecida");
      const [user] = await db.select().from(users).where(eq(users.email, account.email)).limit(1);
      if (!user || !user.isDemo) throw new ApiError(404, "A conta de demonstração não existe. Executa o seed.");
      await createSession(c, user.id);
      await audit({ actorId: user.id, actorRole: user.role, action: "login_demo", targetType: "user", targetId: user.id, ip: c.ip });
      return { ok: true, demo: true, label: account.label };
    },
  },
  {
    method: "POST" as const,
    path: "/auth/logout",
    auth: true,
    handler: async (c: Ctx) => {
      if (c.user) {
        await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, c.user.sessionId));
        await audit({ actorId: c.user.id, actorRole: c.user.role, action: "logout", ip: c.ip });
      }
      c.clearCookie?.(SESSION_COOKIE);
      return { ok: true };
    },
  },
  {
    method: "POST" as const,
    path: "/auth/verify",
    rate: { limit: 12, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const data = verifySchema.parse(c.body);
      const userId = await consumeVerificationCode({
        channel: data.channel,
        target: data.target,
        purpose: data.purpose,
        code: data.code,
      });
      if (!userId) throw new ApiError(400, "Código inválido ou expirado", "codigo_invalido");
      const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      if (!user) throw new ApiError(404, "Conta não encontrada");
      if (data.purpose === "verify_email") await db.update(users).set({ emailVerified: true }).where(eq(users.id, userId));
      if (data.purpose === "verify_phone") await db.update(users).set({ phoneVerified: true }).where(eq(users.id, userId));
      if (data.purpose !== "reset_password") {
        await createSession(c, userId);
        await notify({
          userId,
          type: "conta_verificada",
          title: "Conta confirmada",
          body: "A tua conta foi confirmada com sucesso. Bem-vindo ao EDUCA MOZ!",
          link: "/painel",
          essential: true,
          email: user.email,
        });
      }
      await audit({ actorId: userId, action: `verificacao_${data.purpose}`, targetType: "user", targetId: userId, ip: c.ip });
      return { ok: true, purpose: data.purpose };
    },
  },
  {
    method: "POST" as const,
    path: "/auth/resend",
    rate: { limit: 5, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const data = resendSchema.parse(c.body);
      const norm = normalizeIdentifier(data.target);
      const target = data.channel === "email" ? norm.email : norm.phone;
      const [user] = await db
        .select()
        .from(users)
        .where(data.channel === "email" ? eq(users.email, target as string) : eq(users.phone, target as string))
        .limit(1);
      if (!user) return { ok: true, message: "Se a conta existir, enviámos um novo código." };
      const result = await issueVerificationCode({
        userId: user.id,
        channel: data.channel,
        target: data.channel === "email" ? (user.email as string) : (user.phone as string),
        purpose: data.purpose,
      });
      return {
        ok: true,
        delivery: result.status,
        devCode: result.devCode ?? null,
        message: "Se a conta existir, enviámos um novo código.",
      };
    },
  },
  {
    method: "POST" as const,
    path: "/auth/forgot",
    rate: { limit: 5, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const data = forgotSchema.parse(c.body);
      const { email, phone } = normalizeIdentifier(data.identifier);
      const [user] = await db
        .select()
        .from(users)
        .where(email ? eq(users.email, email) : eq(users.phone, phone as string))
        .limit(1);
      let devCode: string | null = null;
      let channel: "email" | "sms" = email ? "email" : "sms";
      if (user) {
        if (email && !user.email) channel = "sms";
        const target = channel === "email" ? user.email : user.phone;
        if (target) {
          const r = await issueVerificationCode({ userId: user.id, channel, target, purpose: "reset_password" });
          devCode = r.devCode ?? null;
        }
      }
      return {
        ok: true,
        channel,
        target: email ?? phone,
        devCode,
        message: "Se a conta existir, enviámos um código de recuperação.",
      };
    },
  },
  {
    method: "POST" as const,
    path: "/auth/reset",
    rate: { limit: 8, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const data = resetSchema.parse(c.body);
      const userId = await consumeVerificationCode({
        channel: data.channel,
        target: data.target,
        purpose: "reset_password",
        code: data.code,
      });
      if (!userId) throw new ApiError(400, "Código inválido ou expirado", "codigo_invalido");
      const passwordHash = await hashPassword(data.password);
      await db
        .update(users)
        .set({ passwordHash, failedAttempts: 0, lockedUntil: null, updatedAt: new Date() })
        .where(eq(users.id, userId));
      await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.userId, userId));
      const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      await notify({
        userId,
        type: "palavra_passe_alterada",
        title: "Palavra-passe alterada",
        body: "A tua palavra-passe foi redefinida. Se não foste tu, contacta a administração.",
        essential: true,
        email: user?.email ?? null,
      });
      await audit({ actorId: userId, action: "recuperacao_palavra_passe", targetType: "user", targetId: userId, ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "GET" as const,
    path: "/auth/me",
    auth: true,
    handler: async (c: Ctx) => ({ user: c.user }),
  },
];
