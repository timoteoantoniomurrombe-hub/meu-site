/** Utilitários partilhados pelos handlers. */
import { db } from "@/db";
import { certificates, grades, profiles, subjects, tutors, users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { certificateCode } from "@/lib/crypto";
import { notify } from "./services";
import { ApiError, type Ctx } from "./http";
import { AGE_GROUPS, LANGUAGES, PLANS, PAYMENT_PROVIDERS } from "@/lib/constants";
import { integrationStatus } from "./services";

export function isMinorAgeGroup(ageGroup: string | null | undefined): boolean {
  if (!ageGroup) return false;
  return AGE_GROUPS.find((a) => a.value === ageGroup)?.minor ?? false;
}

export function requireVerified(c: Ctx) {
  const u = c.user!;
  if (!u.emailVerified && !u.phoneVerified) {
    throw new ApiError(
      403,
      "Confirma o teu e-mail ou número de telemóvel antes de usar esta funcionalidade.",
      "conta_nao_verificada",
    );
  }
  return u;
}

export async function loadCatalog() {
  const [gradeRows, subjectRows] = await Promise.all([
    db.select().from(grades).orderBy(grades.order),
    db.select().from(subjects).orderBy(subjects.order),
  ]);
  return { grades: gradeRows, subjects: subjectRows };
}

export async function namesFor(gradeId?: number | null, subjectId?: number | null) {
  const [g] = gradeId ? await db.select().from(grades).where(eq(grades.id, gradeId)).limit(1) : [undefined];
  const [s] = subjectId ? await db.select().from(subjects).where(eq(subjects.id, subjectId)).limit(1) : [undefined];
  return { gradeName: g?.name ?? null, subjectName: s?.name ?? null };
}

/** Catálogo público: estrutura curricular, planos e estado das integrações (sem segredos). */
export async function publicCatalog() {
  const { grades: g, subjects: s } = await loadCatalog();
  return {
    grades: g,
    subjects: s,
    languages: LANGUAGES,
    plans: PLANS,
    providers: Object.values(PAYMENT_PROVIDERS).map((p) => ({
      key: p.key,
      name: p.name,
      envVars: p.envVars,
    })),
    integrations: integrationStatus().map((i) => ({
      key: i.key,
      label: i.label,
      configured: i.configured,
      missing: i.missing,
      docs: i.docs,
    })),
  };
}

export async function issueCertificate(params: {
  userId: number;
  kind: "curso" | "formacao" | "avaliacao" | "programa";
  title: string;
  description?: string;
  courseId?: number | null;
  assessmentAttemptId?: number | null;
  isDemo?: boolean;
}) {
  const existing = params.courseId
    ? await db
        .select()
        .from(certificates)
        .where(eq(certificates.courseId, params.courseId))
        .then((rows) => rows.find((r) => r.userId === params.userId))
    : params.assessmentAttemptId
      ? await db
          .select()
          .from(certificates)
          .where(eq(certificates.assessmentAttemptId, params.assessmentAttemptId))
          .then((rows) => rows[0])
      : undefined;
  if (existing) return existing;

  let code = certificateCode();
  for (let i = 0; i < 5; i++) {
    const [clash] = await db.select().from(certificates).where(eq(certificates.code, code)).limit(1);
    if (!clash) break;
    code = certificateCode();
  }
  const [cert] = await db
    .insert(certificates)
    .values({
      code,
      userId: params.userId,
      kind: params.kind,
      title: params.title,
      description: params.description ?? null,
      courseId: params.courseId ?? null,
      assessmentAttemptId: params.assessmentAttemptId ?? null,
      isDemo: params.isDemo ?? false,
    })
    .returning();
  const [u] = await db.select().from(users).where(eq(users.id, params.userId)).limit(1);
  await notify({
    userId: params.userId,
    type: "certificado_emitido",
    title: "Certificado emitido",
    body: `Foi emitido o certificado «${params.title}» com o código ${code}.`,
    link: "/certificados",
    essential: false,
    email: u?.email ?? null,
  });
  return cert;
}

/** Identidade pública mínima de um utilizador (protege menores). */
export async function publicIdentity(userId: number) {
  const [p] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
  const [t] = await db.select().from(tutors).where(eq(tutors.userId, userId)).limit(1);
  const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const full = p?.fullName ?? "Utilizador";
  const minor = p?.isMinor ?? false;
  const parts = full.trim().split(/\s+/);
  const name = minor && parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : full;
  return { id: userId, name, isTutor: Boolean(t && t.status === "active"), role: u?.role ?? "student" };
}

export function intParam(value: string | null | undefined): number | null {
  if (!value) return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function pagination(query: URLSearchParams, defaultSize = 20, maxSize = 100) {
  const page = Math.max(1, intParam(query.get("page")) ?? 1);
  const size = Math.min(maxSize, Math.max(1, intParam(query.get("size")) ?? defaultSize));
  return { page, size, offset: (page - 1) * size };
}
