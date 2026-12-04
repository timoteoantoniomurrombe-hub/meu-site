/**
 * Núcleo HTTP: contexto dos handlers, autenticação por sessão, CSRF,
 * limitação de pedidos, auditoria e despacho de rotas.
 */
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { profiles, sessions, subscriptions, users } from "@/db/schema";
import { and, eq, gt, isNull } from "drizzle-orm";
import { sha256 } from "@/lib/crypto";
import { expireSubscriptions } from "./services";
import type { Role } from "@/lib/constants";

export const SESSION_COOKIE = "em_session";
export const SESSION_TTL_DAYS = 14;

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, message: string, code = "erro", details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface SessionUser {
  id: number;
  email: string | null;
  phone: string | null;
  role: Role;
  adminLevel: string | null;
  status: string;
  isDemo: boolean;
  emailVerified: boolean;
  phoneVerified: boolean;
  sessionId: number;
  profile: {
    fullName: string;
    photoUrl: string | null;
    ageGroup: string | null;
    isMinor: boolean;
    province: string | null;
    district: string | null;
    school: string | null;
    educationLevel: string | null;
    gradeOrCourse: string | null;
    institution: string | null;
    interests: string[];
    guardianEmail: string | null;
    guardianConsent: boolean;
    language: string;
    lowData: boolean;
    memoryEnabled: boolean;
    notifPrefs: { emailNonEssential: boolean; inAppNonEssential: boolean };
  } | null;
  subscription: { id: number; plan: string; endsAt: Date | null; isDemo: boolean } | null;
}

export interface Ctx {
  req: NextRequest;
  url: URL;
  method: string;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  body: any;
  rawBody: string | null;
  ip: string;
  user: SessionUser | null;
  setCookie?: (name: string, value: string, maxAgeSeconds: number) => void;
  clearCookie?: (name: string) => void;
}

export type Handler = (c: Ctx) => Promise<unknown> | unknown;

export interface RouteDef {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  handler: Handler;
  auth?: boolean;
  roles?: readonly Role[];
  rawBody?: boolean;
  public?: boolean; // isenta de CSRF (webhooks externos)
  rate?: { limit: number; windowMs: number };
}

export function requireAuth(c: Ctx): SessionUser {
  if (!c.user) throw new ApiError(401, "Inicia sessão para continuar", "nao_autenticado");
  return c.user;
}

export function requireAdmin(c: Ctx, levels?: string[]): SessionUser {
  const u = requireAuth(c);
  if (u.role !== "admin") throw new ApiError(403, "Acesso reservado a administradores", "sem_permissao");
  if (levels && levels.length && u.adminLevel !== "super" && !levels.includes(u.adminLevel ?? "")) {
    throw new ApiError(403, "O teu nível de administrador não permite esta operação", "sem_permissao");
  }
  return u;
}

export function requireSubscription(c: Ctx): SessionUser {
  const u = requireAuth(c);
  if (!u.subscription) {
    throw new ApiError(
      402,
      "Esta funcionalidade exige uma subscrição activa. Escolhe um plano em Subscrições.",
      "subscricao_necessaria",
    );
  }
  return u;
}

// ─────────────────────────────── Sessões ───────────────────────────────────

export async function getSessionUserByToken(token: string | undefined | null): Promise<SessionUser | null> {
  if (!token) return null;
  const hash = sha256(token);
  const [row] = await db
    .select({
      sessionId: sessions.id,
      lastSeenAt: sessions.lastSeenAt,
      id: users.id,
      email: users.email,
      phone: users.phone,
      role: users.role,
      adminLevel: users.adminLevel,
      status: users.status,
      isDemo: users.isDemo,
      emailVerified: users.emailVerified,
      phoneVerified: users.phoneVerified,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, hash),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, new Date()),
        eq(users.status, "active"),
      ),
    )
    .limit(1);
  if (!row) return null;

  if (Date.now() - row.lastSeenAt.getTime() > 5 * 60 * 1000) {
    await db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, row.sessionId));
  }
  await expireSubscriptions(row.id);

  const [profile] = await db.select().from(profiles).where(eq(profiles.userId, row.id)).limit(1);
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.userId, row.id), eq(subscriptions.status, "active"), gt(subscriptions.endsAt, new Date())))
    .orderBy(subscriptions.endsAt)
    .limit(1);

  return {
    id: row.id,
    email: row.email,
    phone: row.phone,
    role: row.role as Role,
    adminLevel: row.adminLevel,
    status: row.status,
    isDemo: row.isDemo,
    emailVerified: row.emailVerified,
    phoneVerified: row.phoneVerified,
    sessionId: row.sessionId,
    profile: profile
      ? {
          fullName: profile.fullName,
          photoUrl: profile.photoUrl,
          ageGroup: profile.ageGroup,
          isMinor: profile.isMinor,
          province: profile.province,
          district: profile.district,
          school: profile.school,
          educationLevel: profile.educationLevel,
          gradeOrCourse: profile.gradeOrCourse,
          institution: profile.institution,
          interests: profile.interests ?? [],
          guardianEmail: profile.guardianEmail,
          guardianConsent: profile.guardianConsent,
          language: profile.language,
          lowData: profile.lowData,
          memoryEnabled: profile.memoryEnabled,
          notifPrefs: profile.notifPrefs ?? { emailNonEssential: true, inAppNonEssential: true },
        }
      : null,
    subscription: sub ? { id: sub.id, plan: sub.plan, endsAt: sub.endsAt, isDemo: sub.isDemo } : null,
  };
}

// ─────────────────────────── Limitação de pedidos ──────────────────────────

const buckets = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    buckets.set(key, hits);
    return false;
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (!v.length || now - v[v.length - 1] > windowMs) buckets.delete(k);
  }
  return true;
}

// ──────────────────────────── Despacho de rotas ────────────────────────────

function match(segments: string[], parts: string[]): Record<string, string> | null {
  const params: Record<string, string> = {};
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (s === "*") {
      params["rest"] = parts.slice(i).join("/");
      return params;
    }
    const p = parts[i];
    if (p === undefined) return null;
    if (s.startsWith(":")) params[s.slice(1)] = decodeURIComponent(p);
    else if (s !== p) return null;
  }
  return segments.length === parts.length ? params : null;
}

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") || "127.0.0.1";
}

function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export function createDispatcher(routes: RouteDef[]) {
  return async function dispatch(req: NextRequest, slug: string[]): Promise<Response> {
    const method = req.method.toUpperCase();
    const parts = slug.filter(Boolean);
    const path = "/" + parts.join("/");
    const url = new URL(req.url);
    const ip = clientIp(req);
    const setCookies: string[] = [];

    try {
      let matched: { route: RouteDef; params: Record<string, string> } | null = null;
      for (const route of routes) {
        if (route.method !== method) continue;
        const params = match(route.path.split("/").filter(Boolean), parts);
        if (params) {
          matched = { route, params };
          break;
        }
      }
      if (!matched) throw new ApiError(404, "Rota não encontrada", "nao_encontrado");
      const { route, params } = matched;

      // CSRF: mutações exigem cabeçalho próprio e mesma origem.
      if (!["GET", "HEAD", "OPTIONS"].includes(method) && !route.public) {
        if (req.headers.get("x-em-client") !== "web") {
          throw new ApiError(403, "Pedido bloqueado (cabeçalho de segurança em falta)", "csrf");
        }
        const origin = req.headers.get("origin");
        if (origin) {
          const originHost = new URL(origin).host;
          if (originHost !== url.host) throw new ApiError(403, "Pedido bloqueado (origem inválida)", "csrf");
        }
      }

      if (route.rate && !rateLimit(`${ip}:${route.path}`, route.rate.limit, route.rate.windowMs)) {
        throw new ApiError(429, "Demasiados pedidos. Aguarda um momento e tenta novamente.", "limite");
      }

      let rawBody: string | null = null;
      let body: any = undefined;
      if (!["GET", "HEAD"].includes(method)) {
        if (route.rawBody) {
          rawBody = await req.text();
        } else {
          const ct = req.headers.get("content-type") || "";
          if (ct.includes("application/json")) {
            rawBody = await req.text();
            try {
              body = rawBody ? JSON.parse(rawBody) : {};
            } catch {
              throw new ApiError(400, "JSON inválido", "json_invalido");
            }
          } else if (ct.includes("multipart/form-data")) {
            body = await req.formData();
          } else {
            rawBody = await req.text();
            body = rawBody;
          }
        }
      }

      const token = parseCookies(req.headers.get("cookie"))[SESSION_COOKIE] ?? null;
      const user = route.auth || route.roles ? await getSessionUserByToken(token) : null;
      if ((route.auth || route.roles) && !user) {
        throw new ApiError(401, "A tua sessão expirou ou não iniciaste sessão", "nao_autenticado");
      }
      if (route.roles && user && !route.roles.includes(user.role)) {
        throw new ApiError(403, "Não tens permissão para esta área", "sem_permissao");
      }

      const ctx: Ctx = {
        req,
        url,
        method,
        path,
        params,
        query: url.searchParams,
        body,
        rawBody,
        ip,
        user,
        setCookie: (name, value, maxAge) =>
          setCookies.push(
            `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${
              process.env.NODE_ENV === "production" && url.protocol === "https:" ? "; Secure" : ""
            }`,
          ),
        clearCookie: (name) => setCookies.push(`${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`),
      };

      const result = await route.handler(ctx);
      const res =
        result instanceof Response
          ? result
          : NextResponse.json(result === undefined ? { ok: true } : result);
      for (const c of setCookies) res.headers.append("Set-Cookie", c);
      return res;
    } catch (err: any) {
      let status = 500;
      let payload: Record<string, unknown> = { error: "Ocorreu um erro interno. Tenta novamente.", code: "interno" };
      if (err instanceof ApiError) {
        status = err.status;
        payload = { error: err.message, code: err.code };
        if (err.details !== undefined) payload.details = err.details;
      } else if (err?.name === "ZodError") {
        status = 400;
        const issues = (err.issues ?? []) as Array<{ path: (string | number)[]; message: string }>;
        payload = {
          error: issues.map((i) => `${i.path.join(".") ? i.path.join(".") + ": " : ""}${i.message}`).join("; "),
          code: "validacao",
        };
      } else {
        console.error(`[api] erro em ${method} ${path}:`, err);
      }
      const res = NextResponse.json(payload, { status });
      for (const c of setCookies) res.headers.append("Set-Cookie", c);
      return res;
    }
  };
}
