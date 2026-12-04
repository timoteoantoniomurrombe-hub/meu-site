/** Painel Administrativo Geral e gestão do Educa IA. Todas as operações sensíveis são auditadas. */
import { db } from "@/db";
import {
  aiFeedback,
  aiMessages,
  aiUsageLogs,
  assessmentAttempts,
  assessmentQuestions,
  assessments,
  auditLogs,
  certificates,
  communityComments,
  communityPosts,
  courses,
  documentPages,
  enrollments,
  exercises,
  knowledgeDocuments,
  lessons,
  libraryItems,
  materialRequests,
  modules,
  notifications,
  outbox,
  payments,
  profiles,
  reports,
  subjects,
  subscriptions,
  tutorApplications,
  tutorMessages,
  tutorReviews,
  tutors,
  users,
} from "@/db/schema";
import { and, count, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { ApiError, requireAdmin, type Ctx } from "../http";
import {
  adminUserSchema,
  assessmentSchema,
  courseSchema,
  exerciseSchema,
  lessonSchema,
  libraryItemSchema,
  moduleSchema,
  settingSchema,
} from "@/lib/validation";
import { PLANS, type PlanKey } from "@/lib/constants";
import { activateSubscription, audit, getSetting, integrationStatus, notify, saveUpload, setSetting } from "../services";
import { ingestDocument } from "../ai/rag";
import { getAIProvider } from "../ai/provider";
import { intParam, issueCertificate, pagination } from "../helpers";
import { slugify } from "@/lib/format";

const SUPER = ["super"];
const FINANCE = ["super", "manager"];

async function userMap(ids: number[]) {
  if (!ids.length) return new Map<number, string>();
  const rows = await db.select().from(profiles).where(inArray(profiles.userId, ids));
  return new Map(rows.map((p) => [p.userId, p.fullName]));
}

export const adminRoutes = [
  // ───────────── Visão geral ─────────────
  {
    method: "GET" as const,
    path: "/admin/overview",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const [
        [uCount],
        [cCount],
        [eCount],
        [docCount],
        [approvedDocs],
        [attemptCount],
        [activeSubs],
        [confirmed],
        [openReports],
        [pendingApps],
        [pendingRequests],
        [certCount],
        [postCount],
      ] = await Promise.all([
        db.select({ value: count() }).from(users),
        db.select({ value: count() }).from(courses),
        db.select({ value: count() }).from(enrollments),
        db.select({ value: count() }).from(knowledgeDocuments),
        db.select({ value: count() }).from(knowledgeDocuments).where(eq(knowledgeDocuments.status, "approved")),
        db.select({ value: count() }).from(assessmentAttempts),
        db.select({ value: count() }).from(subscriptions).where(eq(subscriptions.status, "active")),
        db
          .select({ total: sql<number>`coalesce(sum(${payments.amountMtn}),0)::int`, n: count() })
          .from(payments)
          .where(eq(payments.status, "confirmed")),
        db.select({ value: count() }).from(reports).where(eq(reports.status, "open")),
        db.select({ value: count() }).from(tutorApplications).where(eq(tutorApplications.status, "pending")),
        db.select({ value: count() }).from(materialRequests).where(eq(materialRequests.status, "pendente")),
        db.select({ value: count() }).from(certificates),
        db.select({ value: count() }).from(communityPosts),
      ]);
      const byRole = await db.select({ role: users.role, total: count() }).from(users).groupBy(users.role);
      return {
        users: Number(uCount.value),
        usersByRole: byRole,
        courses: Number(cCount.value),
        enrollments: Number(eCount.value),
        documents: Number(docCount.value),
        approvedDocuments: Number(approvedDocs.value),
        assessmentAttempts: Number(attemptCount.value),
        activeSubscriptions: Number(activeSubs.value),
        confirmedPayments: { totalMtn: Number(confirmed.total), count: Number(confirmed.n) },
        openReports: Number(openReports.value),
        pendingTutorApplications: Number(pendingApps.value),
        pendingMaterialRequests: Number(pendingRequests.value),
        certificates: Number(certCount.value),
        communityPosts: Number(postCount.value),
      };
    },
  },

  // ───────────── Utilizadores ─────────────
  {
    method: "GET" as const,
    path: "/admin/users",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const q = c.query.get("q")?.trim();
      const role = c.query.get("role");
      const { size, offset } = pagination(c.query, 25, 100);
      const conds = [];
      if (role) conds.push(eq(users.role, role));
      if (q) {
        conds.push(
          or(
            ilike(users.email, `%${q}%`),
            sql`exists (select 1 from profiles p where p.user_id = ${users.id} and p.full_name ilike ${"%" + q + "%"})`,
          )!,
        );
      }
      const rows = await db
        .select({
          id: users.id,
          email: users.email,
          phone: users.phone,
          role: users.role,
          adminLevel: users.adminLevel,
          status: users.status,
          emailVerified: users.emailVerified,
          phoneVerified: users.phoneVerified,
          isDemo: users.isDemo,
          createdAt: users.createdAt,
          fullName: profiles.fullName,
          province: profiles.province,
          isMinor: profiles.isMinor,
        })
        .from(users)
        .leftJoin(profiles, eq(profiles.userId, users.id))
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(users.createdAt))
        .limit(size)
        .offset(offset);
      const subs = await db.select().from(subscriptions).where(eq(subscriptions.status, "active"));
      return { users: rows.map((r) => ({ ...r, subscription: subs.find((s) => s.userId === r.id) ?? null })) };
    },
  },
  {
    method: "PATCH" as const,
    path: "/admin/users/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, SUPER);
      const data = adminUserSchema.parse(c.body);
      const id = Number(c.params.id);
      if (id === admin.id && data.status === "suspended") throw new ApiError(400, "Não podes suspender a tua própria conta");
      await db
        .update(users)
        .set({
          ...(data.status ? { status: data.status } : {}),
          ...(data.role ? { role: data.role } : {}),
          ...(data.adminLevel !== undefined ? { adminLevel: data.adminLevel } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, id));
      await audit({
        actorId: admin.id,
        actorRole: admin.role,
        action: "utilizador_actualizado",
        targetType: "user",
        targetId: id,
        details: data,
        ip: c.ip,
      });
      return { ok: true };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/users/:id/grant",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, FINANCE);
      const plan = String(c.body?.plan ?? "") as PlanKey;
      const reason = String(c.body?.reason ?? "").trim();
      if (!PLANS[plan]) throw new ApiError(400, "Plano inválido");
      if (reason.length < 5) throw new ApiError(400, "Indica o motivo da concessão");
      const id = Number(c.params.id);
      const sub = await activateSubscription({ userId: id, plan, grantedBy: admin.id, grantReason: reason });
      await audit({
        actorId: admin.id,
        actorRole: admin.role,
        action: "subscricao_concedida",
        targetType: "subscription",
        targetId: sub.id,
        details: { userId: id, plan, reason },
        ip: c.ip,
      });
      return { subscription: sub };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/users/:id/notify",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c);
      const title = String(c.body?.title ?? "").trim();
      const body = String(c.body?.body ?? "").trim();
      if (title.length < 3 || body.length < 3) throw new ApiError(400, "Preenche o título e a mensagem");
      const [u] = await db.select().from(users).where(eq(users.id, Number(c.params.id))).limit(1);
      if (!u) throw new ApiError(404, "Utilizador não encontrado");
      await notify({ userId: u.id, type: "administracao", title, body, essential: true, email: u.email });
      await audit({ actorId: admin.id, actorRole: admin.role, action: "notificacao_enviada", targetType: "user", targetId: u.id, ip: c.ip });
      return { ok: true };
    },
  },

  // ───────────── Documentos e base de conhecimentos ─────────────
  {
    method: "GET" as const,
    path: "/admin/documents",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const status = c.query.get("status");
      const rows = await db
        .select()
        .from(knowledgeDocuments)
        .where(status ? eq(knowledgeDocuments.status, status) : undefined)
        .orderBy(desc(knowledgeDocuments.createdAt))
        .limit(200);
      const names = await userMap(rows.flatMap((r) => [r.uploadedBy ?? 0, r.approvedBy ?? 0]));
      return {
        documents: rows.map((r) => ({
          ...r,
          uploadedByName: r.uploadedBy ? names.get(r.uploadedBy) ?? null : null,
          approvedByName: r.approvedBy ? names.get(r.approvedBy) ?? null : null,
        })),
      };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/documents",
    roles: ["admin"] as const,
    rate: { limit: 20, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c);
      const form = c.body as FormData;
      const text = (k: string) => String(form.get(k) ?? "").trim() || null;
      const title = text("title");
      const licenseBasis = text("licenseBasis");
      if (!title) throw new ApiError(400, "Indica o título do documento");
      if (!licenseBasis) throw new ApiError(400, "Indica o fundamento legal ou a licença do documento");
      const file = form.get("file");
      const content = text("content");
      let storagePath: string | null = null;
      let fileMime: string | null = null;
      let fileName: string | null = null;
      let fileSize: number | null = null;
      if (file instanceof File && file.size > 0) {
        const up = await saveUpload({
          ownerId: admin.id,
          purpose: "library",
          fileName: file.name,
          mime: file.type,
          buffer: Buffer.from(await file.arrayBuffer()),
          visibility: "admin",
        });
        storagePath = up.storagePath;
        fileMime = up.mime;
        fileName = up.fileName;
        fileSize = up.size;
      } else if (content) {
        const up = await saveUpload({
          ownerId: admin.id,
          purpose: "library",
          fileName: `${slugify(title) || "documento"}.txt`,
          mime: "text/plain",
          buffer: Buffer.from(content, "utf8"),
          visibility: "admin",
        });
        storagePath = up.storagePath;
        fileMime = up.mime;
        fileName = up.fileName;
        fileSize = up.size;
      }
      const [doc] = await db
        .insert(knowledgeDocuments)
        .values({
          title,
          author: text("author"),
          publisher: text("publisher"),
          edition: text("edition"),
          country: text("country") ?? "Moçambique",
          level: text("level"),
          gradeId: intParam(text("gradeId")),
          subjectId: intParam(text("subjectId")),
          chapter: text("chapter"),
          topic: text("topic"),
          language: text("language") ?? "pt",
          license: text("license"),
          licenseBasis,
          fileName,
          fileMime,
          fileSize,
          storagePath,
          uploadedBy: admin.id,
        })
        .returning();
      await audit({
        actorId: admin.id,
        actorRole: admin.role,
        action: "documento_carregado",
        targetType: "document",
        targetId: doc.id,
        details: { title, licenseBasis },
        ip: c.ip,
      });
      let ingestion = null;
      let ingestionError: string | null = null;
      if (storagePath) {
        try {
          ingestion = await ingestDocument(doc.id);
        } catch (e) {
          ingestionError = (e as Error).message;
        }
      }
      const [fresh] = await db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.id, doc.id)).limit(1);
      return { document: fresh, ingestion, ingestionError };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/documents/:id/process",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c);
      const id = Number(c.params.id);
      try {
        const result = await ingestDocument(id);
        await audit({ actorId: admin.id, actorRole: admin.role, action: "documento_processado", targetType: "document", targetId: id, details: { ...result }, ip: c.ip });
        return { result };
      } catch (e) {
        throw new ApiError(400, (e as Error).message, "processamento_falhado");
      }
    },
  },
  {
    method: "GET" as const,
    path: "/admin/documents/:id/pages",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const pages = await db
        .select()
        .from(documentPages)
        .where(eq(documentPages.documentId, Number(c.params.id)))
        .orderBy(documentPages.pageNumber, documentPages.chunkIndex)
        .limit(300);
      return { pages: pages.map((p) => ({ ...p, embedding: p.embedding ? `${p.embedding.length} dimensões` : null })) };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/documents/:id/approve",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager", "content"]);
      const id = Number(c.params.id);
      const [doc] = await db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.id, id)).limit(1);
      if (!doc) throw new ApiError(404, "Documento não encontrado");
      if (doc.chunkCount === 0) throw new ApiError(400, "Processa o documento antes de o aprovar");
      if (!doc.licenseBasis) throw new ApiError(400, "O documento precisa de um fundamento legal ou licença");
      await db
        .update(knowledgeDocuments)
        .set({ status: "approved", approvedBy: admin.id, approvedAt: new Date(), rejectedReason: null, updatedAt: new Date() })
        .where(eq(knowledgeDocuments.id, id));
      await audit({ actorId: admin.id, actorRole: admin.role, action: "documento_aprovado", targetType: "document", targetId: id, details: { title: doc.title }, ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/documents/:id/reject",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager", "content"]);
      const id = Number(c.params.id);
      const reason = String(c.body?.reason ?? "").trim();
      if (reason.length < 3) throw new ApiError(400, "Indica o motivo da rejeição");
      await db
        .update(knowledgeDocuments)
        .set({ status: "rejected", rejectedReason: reason, updatedAt: new Date() })
        .where(eq(knowledgeDocuments.id, id));
      await audit({ actorId: admin.id, actorRole: admin.role, action: "documento_rejeitado", targetType: "document", targetId: id, details: { reason }, ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "DELETE" as const,
    path: "/admin/documents/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, SUPER);
      const id = Number(c.params.id);
      await db.delete(knowledgeDocuments).where(eq(knowledgeDocuments.id, id));
      await audit({ actorId: admin.id, actorRole: admin.role, action: "documento_eliminado", targetType: "document", targetId: id, ip: c.ip });
      return { ok: true };
    },
  },

  // ───────────── Cursos ─────────────
  {
    method: "GET" as const,
    path: "/admin/courses",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const rows = await db.select().from(courses).orderBy(desc(courses.createdAt));
      const mods = await db.select().from(modules);
      const ls = await db.select().from(lessons);
      return {
        courses: rows.map((r) => ({
          ...r,
          moduleCount: mods.filter((m) => m.courseId === r.id).length,
          lessonCount: ls.filter((l) => mods.some((m) => m.id === l.moduleId && m.courseId === r.id)).length,
          pendingReview: ls.filter((l) => l.reviewStatus === "pending_review" && mods.some((m) => m.id === l.moduleId && m.courseId === r.id)).length,
        })),
      };
    },
  },
  {
    method: "GET" as const,
    path: "/admin/courses/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const id = Number(c.params.id);
      const [course] = await db.select().from(courses).where(eq(courses.id, id)).limit(1);
      if (!course) throw new ApiError(404, "Curso não encontrado");
      const mods = await db.select().from(modules).where(eq(modules.courseId, id)).orderBy(modules.order);
      const ls = mods.length ? await db.select().from(lessons).where(inArray(lessons.moduleId, mods.map((m) => m.id))).orderBy(lessons.order) : [];
      return { course, modules: mods.map((m) => ({ ...m, lessons: ls.filter((l) => l.moduleId === m.id) })) };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/courses",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager", "content"]);
      const data = courseSchema.parse(c.body);
      const [row] = await db
        .insert(courses)
        .values({
          slug: `${slugify(data.title)}-${Date.now().toString(36)}`,
          title: data.title,
          description: data.description,
          level: data.level,
          gradeId: data.gradeId ?? null,
          subjectId: data.subjectId ?? null,
          category: data.category ?? null,
          status: data.status,
          createdBy: admin.id,
          publishedAt: data.status === "published" ? new Date() : null,
        })
        .returning();
      await audit({ actorId: admin.id, actorRole: admin.role, action: "curso_criado", targetType: "course", targetId: row.id, ip: c.ip });
      return { course: row };
    },
  },
  {
    method: "PATCH" as const,
    path: "/admin/courses/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager", "content"]);
      const id = Number(c.params.id);
      const data = courseSchema.partial().parse(c.body);
      if (data.status === "published") {
        const mods = await db.select().from(modules).where(eq(modules.courseId, id));
        const ls = mods.length ? await db.select().from(lessons).where(inArray(lessons.moduleId, mods.map((m) => m.id))) : [];
        if (ls.some((l) => l.reviewStatus === "pending_review")) {
          throw new ApiError(400, "Existem lições geradas por IA por rever. Revê-as antes de publicar o curso.");
        }
      }
      await db
        .update(courses)
        .set({
          ...(data.title ? { title: data.title } : {}),
          ...(data.description ? { description: data.description } : {}),
          ...(data.level ? { level: data.level } : {}),
          ...(data.gradeId !== undefined ? { gradeId: data.gradeId } : {}),
          ...(data.subjectId !== undefined ? { subjectId: data.subjectId } : {}),
          ...(data.category !== undefined ? { category: data.category } : {}),
          ...(data.status ? { status: data.status, publishedAt: data.status === "published" ? new Date() : null } : {}),
          updatedAt: new Date(),
        })
        .where(eq(courses.id, id));
      await audit({ actorId: admin.id, actorRole: admin.role, action: "curso_actualizado", targetType: "course", targetId: id, details: data, ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "DELETE" as const,
    path: "/admin/courses/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, SUPER);
      await db.delete(courses).where(eq(courses.id, Number(c.params.id)));
      await audit({ actorId: admin.id, actorRole: admin.role, action: "curso_eliminado", targetType: "course", targetId: c.params.id, ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/modules",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c, ["super", "manager", "content"]);
      const data = moduleSchema.parse(c.body);
      const [row] = await db.insert(modules).values(data).returning();
      return { module: row };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/lessons",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager", "content"]);
      const data = lessonSchema.parse(c.body);
      const [row] = await db.insert(lessons).values(data).returning();
      await audit({ actorId: admin.id, actorRole: admin.role, action: "licao_criada", targetType: "lesson", targetId: row.id, details: { aiGenerated: data.aiGenerated }, ip: c.ip });
      return { lesson: row };
    },
  },
  {
    method: "PATCH" as const,
    path: "/admin/lessons/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager", "content"]);
      const data = lessonSchema.partial().parse(c.body);
      await db.update(lessons).set(data).where(eq(lessons.id, Number(c.params.id)));
      await audit({ actorId: admin.id, actorRole: admin.role, action: "licao_actualizada", targetType: "lesson", targetId: c.params.id, details: data, ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "DELETE" as const,
    path: "/admin/lessons/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c, ["super", "manager", "content"]);
      await db.delete(lessons).where(eq(lessons.id, Number(c.params.id)));
      return { ok: true };
    },
  },

  // ───────────── Exercícios e avaliações ─────────────
  {
    method: "GET" as const,
    path: "/admin/exercises",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const rows = await db.select().from(exercises).orderBy(desc(exercises.createdAt)).limit(200);
      return { exercises: rows };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/exercises",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager", "content"]);
      const data = exerciseSchema.parse(c.body);
      const [row] = await db.insert(exercises).values({ ...data, explanation: data.explanation ?? null }).returning();
      await audit({ actorId: admin.id, actorRole: admin.role, action: "exercicio_criado", targetType: "exercise", targetId: row.id, ip: c.ip });
      return { exercise: row };
    },
  },
  {
    method: "DELETE" as const,
    path: "/admin/exercises/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c, ["super", "manager", "content"]);
      await db.delete(exercises).where(eq(exercises.id, Number(c.params.id)));
      return { ok: true };
    },
  },
  {
    method: "GET" as const,
    path: "/admin/assessments",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const rows = await db.select().from(assessments).orderBy(desc(assessments.createdAt)).limit(200);
      const counts = await db
        .select({ assessmentId: assessmentQuestions.assessmentId, total: count() })
        .from(assessmentQuestions)
        .groupBy(assessmentQuestions.assessmentId);
      return { assessments: rows.map((r) => ({ ...r, questionCount: Number(counts.find((x) => x.assessmentId === r.id)?.total ?? 0) })) };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/assessments",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager", "content"]);
      const data = assessmentSchema.parse(c.body);
      const [row] = await db
        .insert(assessments)
        .values({
          slug: `${slugify(data.title)}-${Date.now().toString(36)}`,
          title: data.title,
          description: data.description ?? null,
          kind: data.kind,
          gradeId: data.gradeId ?? null,
          subjectId: data.subjectId ?? null,
          topic: data.topic ?? null,
          year: data.year ?? null,
          durationMinutes: data.durationMinutes,
          isOfficial: data.isOfficial,
          status: data.status,
          createdBy: admin.id,
        })
        .returning();
      await db.insert(assessmentQuestions).values(
        data.questions.map((q, i) => ({
          assessmentId: row.id,
          order: i + 1,
          type: q.type,
          prompt: q.prompt,
          options: q.options,
          correctAnswer: q.correctAnswer,
          points: q.points,
          criteria: q.criteria ?? null,
          explanation: q.explanation ?? null,
        })),
      );
      await audit({ actorId: admin.id, actorRole: admin.role, action: "avaliacao_criada", targetType: "assessment", targetId: row.id, details: { kind: data.kind, isOfficial: data.isOfficial }, ip: c.ip });
      return { assessment: row };
    },
  },
  {
    method: "PATCH" as const,
    path: "/admin/assessments/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager", "content"]);
      const status = String(c.body?.status ?? "");
      if (!["draft", "pending_review", "published"].includes(status)) throw new ApiError(400, "Estado inválido");
      await db.update(assessments).set({ status }).where(eq(assessments.id, Number(c.params.id)));
      await audit({ actorId: admin.id, actorRole: admin.role, action: "avaliacao_estado", targetType: "assessment", targetId: c.params.id, details: { status }, ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "DELETE" as const,
    path: "/admin/assessments/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c, SUPER);
      await db.delete(assessments).where(eq(assessments.id, Number(c.params.id)));
      return { ok: true };
    },
  },

  // ───────────── Biblioteca e pedidos ─────────────
  {
    method: "GET" as const,
    path: "/admin/library",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const rows = await db.select().from(libraryItems).orderBy(desc(libraryItems.createdAt)).limit(200);
      return { items: rows };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/library",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager", "content"]);
      const data = libraryItemSchema.parse(c.body);
      const [row] = await db
        .insert(libraryItems)
        .values({
          title: data.title,
          author: data.author ?? null,
          publisher: data.publisher ?? null,
          edition: data.edition ?? null,
          year: data.year ?? null,
          level: data.level ?? null,
          gradeId: data.gradeId ?? null,
          subjectId: data.subjectId ?? null,
          category: data.category ?? null,
          language: data.language,
          license: data.license ?? null,
          description: data.description ?? null,
          fileDocumentId: data.fileDocumentId ?? null,
        })
        .returning();
      await audit({ actorId: admin.id, actorRole: admin.role, action: "livro_publicado", targetType: "library_item", targetId: row.id, ip: c.ip });
      return { item: row };
    },
  },
  {
    method: "PATCH" as const,
    path: "/admin/library/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c, ["super", "manager", "content"]);
      const status = String(c.body?.status ?? "");
      if (!["published", "hidden"].includes(status)) throw new ApiError(400, "Estado inválido");
      await db.update(libraryItems).set({ status }).where(eq(libraryItems.id, Number(c.params.id)));
      return { ok: true };
    },
  },
  {
    method: "DELETE" as const,
    path: "/admin/library/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c, ["super", "manager", "content"]);
      await db.delete(libraryItems).where(eq(libraryItems.id, Number(c.params.id)));
      return { ok: true };
    },
  },
  {
    method: "GET" as const,
    path: "/admin/requests",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const rows = await db.select().from(materialRequests).orderBy(desc(materialRequests.createdAt)).limit(200);
      const names = await userMap(rows.map((r) => r.userId));
      return { requests: rows.map((r) => ({ ...r, userName: names.get(r.userId) ?? "Utilizador" })) };
    },
  },
  {
    method: "PATCH" as const,
    path: "/admin/requests/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager", "content"]);
      const status = String(c.body?.status ?? "");
      if (!["pendente", "em_preparacao", "disponibilizado", "rejeitado"].includes(status)) throw new ApiError(400, "Estado inválido");
      const id = Number(c.params.id);
      const [req] = await db
        .update(materialRequests)
        .set({ status, adminNote: c.body?.adminNote ?? null, updatedAt: new Date() })
        .where(eq(materialRequests.id, id))
        .returning();
      if (req) {
        await notify({
          userId: req.userId,
          type: "pedido_material",
          title: `Pedido de material: ${status.replace("_", " ")}`,
          body: `O teu pedido «${req.title}» passou ao estado «${status.replace("_", " ")}».${req.adminNote ? ` Nota: ${req.adminNote}` : ""}`,
          link: "/biblioteca",
          essential: status === "disponibilizado",
        });
      }
      await audit({ actorId: admin.id, actorRole: admin.role, action: "pedido_material_actualizado", targetType: "material_request", targetId: id, details: { status }, ip: c.ip });
      return { ok: true };
    },
  },

  // ───────────── Explicadores ─────────────
  {
    method: "GET" as const,
    path: "/admin/tutor-applications",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const status = c.query.get("status");
      const rows = await db
        .select()
        .from(tutorApplications)
        .where(status ? eq(tutorApplications.status, status) : undefined)
        .orderBy(desc(tutorApplications.createdAt));
      return { applications: rows };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/tutor-applications/:id/decision",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager"]);
      const id = Number(c.params.id);
      const decision = String(c.body?.decision ?? "");
      const note = String(c.body?.note ?? "").trim();
      if (!["approved", "rejected"].includes(decision)) throw new ApiError(400, "Decisão inválida");
      const [app] = await db.select().from(tutorApplications).where(eq(tutorApplications.id, id)).limit(1);
      if (!app) throw new ApiError(404, "Candidatura não encontrada");
      await db
        .update(tutorApplications)
        .set({ status: decision, reviewNote: note || null, reviewedBy: admin.id, reviewedAt: new Date() })
        .where(eq(tutorApplications.id, id));
      if (decision === "approved") {
        const [existing] = app.userId ? await db.select().from(tutors).where(eq(tutors.userId, app.userId)).limit(1) : [undefined];
        if (!existing) {
          await db.insert(tutors).values({
            userId: app.userId,
            applicationId: app.id,
            fullName: app.fullName,
            photoUrl: app.photoUrl,
            age: app.age,
            location: app.location,
            formation: app.formation,
            experience: app.experience,
            subjects: app.subjects,
            presentation: app.presentation,
          });
        }
        if (app.userId) {
          await db.update(users).set({ role: "tutor", updatedAt: new Date() }).where(eq(users.id, app.userId));
          await notify({
            userId: app.userId,
            type: "candidatura_aprovada",
            title: "Candidatura aprovada",
            body: "A tua candidatura a explicador foi aprovada. Já podes responder na comunidade e receber mensagens de estudantes.",
            link: "/explicacoes",
            essential: true,
          });
        }
      } else if (app.userId) {
        await notify({
          userId: app.userId,
          type: "candidatura_rejeitada",
          title: "Candidatura não aprovada",
          body: `A tua candidatura não foi aprovada.${note ? ` Motivo: ${note}` : ""}`,
          essential: true,
        });
      }
      await audit({ actorId: admin.id, actorRole: admin.role, action: `candidatura_${decision}`, targetType: "tutor_application", targetId: id, details: { note }, ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "GET" as const,
    path: "/admin/tutors",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const rows = await db.select().from(tutors).orderBy(desc(tutors.createdAt));
      const reviews = await db.select().from(tutorReviews).orderBy(desc(tutorReviews.createdAt));
      return { tutors: rows, reviews };
    },
  },
  {
    method: "PATCH" as const,
    path: "/admin/tutors/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager"]);
      const status = String(c.body?.status ?? "");
      if (!["active", "suspended"].includes(status)) throw new ApiError(400, "Estado inválido");
      await db.update(tutors).set({ status }).where(eq(tutors.id, Number(c.params.id)));
      await audit({ actorId: admin.id, actorRole: admin.role, action: "explicador_estado", targetType: "tutor", targetId: c.params.id, details: { status }, ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "PATCH" as const,
    path: "/admin/tutor-reviews/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c, ["super", "manager", "moderator"]);
      const status = String(c.body?.status ?? "");
      if (!["published", "hidden"].includes(status)) throw new ApiError(400, "Estado inválido");
      await db.update(tutorReviews).set({ status }).where(eq(tutorReviews.id, Number(c.params.id)));
      return { ok: true };
    },
  },
  {
    method: "GET" as const,
    path: "/admin/tutor-messages",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c, ["super", "manager", "moderator"]);
      const flaggedOnly = c.query.get("flagged") === "true";
      const rows = await db
        .select()
        .from(tutorMessages)
        .where(flaggedOnly ? eq(tutorMessages.flagged, true) : undefined)
        .orderBy(desc(tutorMessages.createdAt))
        .limit(100);
      const names = await userMap(rows.map((r) => r.senderId));
      return { messages: rows.map((m) => ({ ...m, senderName: names.get(m.senderId) ?? "Utilizador" })) };
    },
  },

  // ───────────── Moderação da comunidade ─────────────
  {
    method: "GET" as const,
    path: "/admin/reports",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const status = c.query.get("status");
      const rows = await db
        .select()
        .from(reports)
        .where(status ? eq(reports.status, status) : undefined)
        .orderBy(desc(reports.createdAt))
        .limit(200);
      const names = await userMap(rows.map((r) => r.reporterId));
      return { reports: rows.map((r) => ({ ...r, reporterName: names.get(r.reporterId) ?? "Utilizador" })) };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/reports/:id/resolve",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager", "moderator"]);
      const id = Number(c.params.id);
      const action = String(c.body?.action ?? "dismiss"); // hide | dismiss | suspend_user
      const resolution = String(c.body?.resolution ?? "").trim();
      const [report] = await db.select().from(reports).where(eq(reports.id, id)).limit(1);
      if (!report) throw new ApiError(404, "Denúncia não encontrada");
      if (action === "hide") {
        if (report.targetType === "post") await db.update(communityPosts).set({ status: "hidden" }).where(eq(communityPosts.id, report.targetId));
        if (report.targetType === "comment") await db.update(communityComments).set({ status: "hidden" }).where(eq(communityComments.id, report.targetId));
        if (report.targetType === "tutor") await db.update(tutors).set({ status: "suspended" }).where(eq(tutors.id, report.targetId));
      }
      if (action === "suspend_user") {
        if (report.targetType === "user") await db.update(users).set({ status: "suspended" }).where(eq(users.id, report.targetId));
        if (report.targetType === "post") {
          const [p] = await db.select().from(communityPosts).where(eq(communityPosts.id, report.targetId)).limit(1);
          if (p) await db.update(users).set({ status: "suspended" }).where(eq(users.id, p.userId));
        }
      }
      await db
        .update(reports)
        .set({
          status: action === "dismiss" ? "dismissed" : "resolved",
          resolvedBy: admin.id,
          resolution: resolution || action,
          resolvedAt: new Date(),
        })
        .where(eq(reports.id, id));
      await audit({ actorId: admin.id, actorRole: admin.role, action: "denuncia_resolvida", targetType: "report", targetId: id, details: { action, resolution }, ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "GET" as const,
    path: "/admin/community/posts",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const rows = await db.select().from(communityPosts).orderBy(desc(communityPosts.createdAt)).limit(100);
      const names = await userMap(rows.map((r) => r.userId));
      return { posts: rows.map((p) => ({ ...p, authorName: names.get(p.userId) ?? "Utilizador" })) };
    },
  },
  {
    method: "PATCH" as const,
    path: "/admin/community/posts/:id",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager", "moderator"]);
      const status = String(c.body?.status ?? "");
      if (!["visible", "hidden", "locked"].includes(status)) throw new ApiError(400, "Estado inválido");
      await db.update(communityPosts).set({ status }).where(eq(communityPosts.id, Number(c.params.id)));
      await audit({ actorId: admin.id, actorRole: admin.role, action: "publicacao_moderada", targetType: "post", targetId: c.params.id, details: { status }, ip: c.ip });
      return { ok: true };
    },
  },

  // ───────────── Financeiro ─────────────
  {
    method: "GET" as const,
    path: "/admin/payments",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c, FINANCE);
      const status = c.query.get("status");
      const provider = c.query.get("provider");
      const conds = [];
      if (status) conds.push(eq(payments.status, status));
      if (provider) conds.push(eq(payments.provider, provider));
      const rows = await db
        .select()
        .from(payments)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(payments.createdAt))
        .limit(200);
      const names = await userMap(rows.map((r) => r.userId));
      const byProvider = await db
        .select({ provider: payments.provider, status: payments.status, total: sql<number>`coalesce(sum(${payments.amountMtn}),0)::int`, n: count() })
        .from(payments)
        .groupBy(payments.provider, payments.status);
      const activeSubs = await db.select().from(subscriptions).where(eq(subscriptions.status, "active"));
      return {
        payments: rows.map((p) => ({ ...p, userName: names.get(p.userId) ?? "Utilizador" })),
        summary: byProvider,
        activeSubscriptions: activeSubs.length,
        demoSubscriptions: activeSubs.filter((s) => s.isDemo).length,
      };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/payments/:id/confirm-manual",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, SUPER);
      const id = Number(c.params.id);
      const externalRef = String(c.body?.externalRef ?? "").trim();
      const reason = String(c.body?.reason ?? "").trim();
      if (externalRef.length < 3 || reason.length < 5) {
        throw new ApiError(400, "Indica a referência do extracto do provedor e a justificação");
      }
      const [payment] = await db.select().from(payments).where(eq(payments.id, id)).limit(1);
      if (!payment) throw new ApiError(404, "Pagamento não encontrado");
      if (payment.status === "confirmed") throw new ApiError(400, "Este pagamento já está confirmado");
      await db
        .update(payments)
        .set({
          status: "confirmed",
          externalRef,
          manualConfirmation: true,
          confirmedAt: new Date(),
          rawPayload: { manual: true, externalRef, reason, adminId: admin.id },
          updatedAt: new Date(),
        })
        .where(eq(payments.id, id));
      const sub = await activateSubscription({ userId: payment.userId, plan: payment.plan as PlanKey, paymentId: payment.id });
      await audit({
        actorId: admin.id,
        actorRole: admin.role,
        action: "pagamento_confirmado_manual",
        targetType: "payment",
        targetId: id,
        details: { externalRef, reason, subscriptionId: sub.id, amount: payment.amountMtn },
        ip: c.ip,
      });
      return { ok: true, subscription: sub };
    },
  },

  // ───────────── Certificados ─────────────
  {
    method: "GET" as const,
    path: "/admin/certificates",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const rows = await db.select().from(certificates).orderBy(desc(certificates.issuedAt)).limit(200);
      const names = await userMap(rows.map((r) => r.userId));
      return { certificates: rows.map((x) => ({ ...x, holder: names.get(x.userId) ?? "Titular" })) };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/certificates",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, ["super", "manager"]);
      const userId = Number(c.body?.userId);
      const title = String(c.body?.title ?? "").trim();
      const kind = String(c.body?.kind ?? "programa");
      if (!userId || title.length < 3) throw new ApiError(400, "Indica o utilizador e o título");
      const cert = await issueCertificate({
        userId,
        kind: (["curso", "formacao", "avaliacao", "programa"].includes(kind) ? kind : "programa") as "programa",
        title,
        description: String(c.body?.description ?? "Certificado emitido pela plataforma EDUCA MOZ; não equivale a um diploma oficial reconhecido pelo Estado."),
      });
      await audit({ actorId: admin.id, actorRole: admin.role, action: "certificado_emitido", targetType: "certificate", targetId: cert.id, details: { userId, title }, ip: c.ip });
      return { certificate: cert };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/certificates/:id/revoke",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, SUPER);
      const reason = String(c.body?.reason ?? "").trim();
      if (reason.length < 3) throw new ApiError(400, "Indica o motivo");
      await db.update(certificates).set({ revoked: true, revokedReason: reason }).where(eq(certificates.id, Number(c.params.id)));
      await audit({ actorId: admin.id, actorRole: admin.role, action: "certificado_revogado", targetType: "certificate", targetId: c.params.id, details: { reason }, ip: c.ip });
      return { ok: true };
    },
  },

  // ───────────── Painel do Educa IA ─────────────
  {
    method: "GET" as const,
    path: "/admin/ai/overview",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const provider = getAIProvider();
      const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
      const [docsByStatus, [chunkCount], [msgCount], usage, feedback, recentErrors, settings] = await Promise.all([
        db.select({ status: knowledgeDocuments.status, total: count() }).from(knowledgeDocuments).groupBy(knowledgeDocuments.status),
        db.select({ value: count() }).from(documentPages),
        db.select({ value: count() }).from(aiMessages),
        db
          .select({
            status: aiUsageLogs.status,
            operation: aiUsageLogs.operation,
            tokensIn: sql<number>`coalesce(sum(${aiUsageLogs.tokensIn}),0)::int`,
            tokensOut: sql<number>`coalesce(sum(${aiUsageLogs.tokensOut}),0)::int`,
            cost: sql<number>`coalesce(sum(${aiUsageLogs.estimatedCostUsd}),0)::float`,
            n: count(),
          })
          .from(aiUsageLogs)
          .where(sql`${aiUsageLogs.createdAt} >= ${since}`)
          .groupBy(aiUsageLogs.status, aiUsageLogs.operation),
        db.select({ rating: aiFeedback.rating, total: count() }).from(aiFeedback).groupBy(aiFeedback.rating),
        db.select().from(aiUsageLogs).where(eq(aiUsageLogs.status, "error")).orderBy(desc(aiUsageLogs.createdAt)).limit(20),
        getSetting("ai", {
          webSearchEnabled: true,
          defaultMode: "rapida",
          maxSources: 5,
          imageGenerationEnabled: true,
          memoryEnabledDefault: true,
        }),
      ]);
      const daily = await db
        .select({
          day: sql<string>`to_char(${aiUsageLogs.createdAt}, 'YYYY-MM-DD')`,
          n: count(),
          cost: sql<number>`coalesce(sum(${aiUsageLogs.estimatedCostUsd}),0)::float`,
        })
        .from(aiUsageLogs)
        .where(sql`${aiUsageLogs.createdAt} >= ${since}`)
        .groupBy(sql`to_char(${aiUsageLogs.createdAt}, 'YYYY-MM-DD')`)
        .orderBy(sql`to_char(${aiUsageLogs.createdAt}, 'YYYY-MM-DD')`);
      const feedbackRows = await db
        .select({ id: aiFeedback.id, rating: aiFeedback.rating, reason: aiFeedback.reason, createdAt: aiFeedback.createdAt })
        .from(aiFeedback)
        .where(eq(aiFeedback.rating, "down"))
        .orderBy(desc(aiFeedback.createdAt))
        .limit(20);
      return {
        provider: { name: provider.name, model: provider.model, configured: provider.configured },
        integrations: integrationStatus(),
        documentsByStatus: docsByStatus,
        indexedSections: Number(chunkCount.value),
        messages: Number(msgCount.value),
        usage30d: usage,
        daily,
        feedback: { counts: feedback, negative: feedbackRows },
        recentErrors: recentErrors.map((e) => ({ id: e.id, operation: e.operation, error: e.error, createdAt: e.createdAt })),
        settings,
        privacyNote:
          "Este painel mostra apenas métricas agregadas e erros técnicos. As conversas privadas dos estudantes não são acessíveis aos administradores.",
      };
    },
  },

  // ───────────── Configurações, auditoria, caixa de saída ─────────────
  {
    method: "GET" as const,
    path: "/admin/settings",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const ai = await getSetting("ai", {});
      return { settings: { ai }, integrations: integrationStatus() };
    },
  },
  {
    method: "PUT" as const,
    path: "/admin/settings",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, SUPER);
      const data = settingSchema.parse(c.body);
      if (!["ai"].includes(data.key)) throw new ApiError(400, "Chave de configuração não permitida");
      await setSetting(data.key, data.value, admin.id);
      await audit({ actorId: admin.id, actorRole: admin.role, action: "configuracao_alterada", targetType: "setting", targetId: data.key, details: data.value, ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "GET" as const,
    path: "/admin/audit",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c, ["super", "manager"]);
      const { size, offset } = pagination(c.query, 50, 200);
      const rows = await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(size).offset(offset);
      const names = await userMap(rows.map((r) => r.actorId ?? 0));
      return { logs: rows.map((r) => ({ ...r, actorName: r.actorId ? names.get(r.actorId) ?? null : null })) };
    },
  },
  {
    method: "GET" as const,
    path: "/admin/outbox",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c, FINANCE);
      const rows = await db.select().from(outbox).orderBy(desc(outbox.createdAt)).limit(100);
      return { messages: rows };
    },
  },
  {
    method: "POST" as const,
    path: "/admin/subjects",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      const admin = requireAdmin(c, SUPER);
      const name = String(c.body?.name ?? "").trim();
      if (name.length < 2) throw new ApiError(400, "Indica o nome da disciplina");
      const [row] = await db
        .insert(subjects)
        .values({ slug: `${slugify(name)}-${Date.now().toString(36)}`, name, level: String(c.body?.level ?? "all") })
        .returning();
      await audit({ actorId: admin.id, actorRole: admin.role, action: "disciplina_criada", targetType: "subject", targetId: row.id, ip: c.ip });
      return { subject: row };
    },
  },
  {
    method: "GET" as const,
    path: "/admin/notifications",
    roles: ["admin"] as const,
    handler: async (c: Ctx) => {
      requireAdmin(c);
      const rows = await db.select().from(notifications).orderBy(desc(notifications.createdAt)).limit(100);
      return { notifications: rows };
    },
  },
];
