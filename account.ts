/** Conta, perfil, sessões, notificações, progresso, painel, ficheiros e memória. */
import { db } from "@/db";
import {
  aiMemory,
  assessmentAttempts,
  assessments,
  certificates,
  communityPosts,
  courses,
  enrollments,
  exerciseAttempts,
  exercises,
  grades,
  knowledgeDocuments,
  lessonProgress,
  lessons,
  libraryItems,
  notifications,
  profiles,
  sessions,
  subjects,
  tutors,
  users,
} from "@/db/schema";
import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { ApiError, requireAuth, type Ctx } from "../http";
import { audit, integrationStatus, readUpload, saveUpload, sendEmail } from "../services";
import { changePasswordSchema, memorySchema, profileSchema } from "@/lib/validation";
import { hashPassword, verifyPassword } from "@/lib/crypto";
import { isMinorAgeGroup, publicCatalog } from "../helpers";

export const accountRoutes = [
  {
    method: "GET" as const,
    path: "/catalog",
    handler: async () => publicCatalog(),
  },
  {
    method: "GET" as const,
    path: "/public/home",
    handler: async () => {
      const [courseRows, [libCount], [docCount], [tutorCount]] = await Promise.all([
        db
          .select({
            id: courses.id,
            title: courses.title,
            description: courses.description,
            category: courses.category,
            isDemo: courses.isDemo,
            gradeName: grades.name,
            subjectName: subjects.name,
          })
          .from(courses)
          .leftJoin(grades, eq(grades.id, courses.gradeId))
          .leftJoin(subjects, eq(subjects.id, courses.subjectId))
          .where(eq(courses.status, "published"))
          .orderBy(desc(courses.publishedAt))
          .limit(3),
        db.select({ value: count() }).from(libraryItems).where(eq(libraryItems.status, "published")),
        db.select({ value: count() }).from(knowledgeDocuments).where(eq(knowledgeDocuments.status, "approved")),
        db.select({ value: count() }).from(tutors).where(eq(tutors.status, "active")),
      ]);
      return {
        courses: courseRows,
        libraryItems: Number(libCount.value),
        approvedDocuments: Number(docCount.value),
        activeTutors: Number(tutorCount.value),
        integrations: integrationStatus().map((i) => ({ key: i.key, label: i.label, configured: i.configured, docs: i.docs })),
      };
    },
  },
  {
    method: "GET" as const,
    path: "/dashboard",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const [enr, attempts, exAttempts, certs, mem, recentLessons] = await Promise.all([
        db
          .select({
            id: enrollments.id,
            courseId: enrollments.courseId,
            progress: enrollments.progress,
            status: enrollments.status,
            enrolledAt: enrollments.enrolledAt,
            title: courses.title,
            slug: courses.slug,
          })
          .from(enrollments)
          .innerJoin(courses, eq(courses.id, enrollments.courseId))
          .where(eq(enrollments.userId, u.id))
          .orderBy(desc(enrollments.enrolledAt)),
        db
          .select({
            id: assessmentAttempts.id,
            percentage: assessmentAttempts.percentage,
            submittedAt: assessmentAttempts.submittedAt,
            title: assessments.title,
            kind: assessments.kind,
          })
          .from(assessmentAttempts)
          .innerJoin(assessments, eq(assessments.id, assessmentAttempts.assessmentId))
          .where(and(eq(assessmentAttempts.userId, u.id), eq(assessmentAttempts.status, "submitted")))
          .orderBy(desc(assessmentAttempts.submittedAt))
          .limit(5),
        db
          .select({ isCorrect: exerciseAttempts.isCorrect, createdAt: exerciseAttempts.createdAt })
          .from(exerciseAttempts)
          .where(eq(exerciseAttempts.userId, u.id)),
        db.select().from(certificates).where(eq(certificates.userId, u.id)),
        db.select().from(aiMemory).where(eq(aiMemory.userId, u.id)).orderBy(desc(aiMemory.lastStudiedAt)).limit(8),
        db
          .select({ lessonId: lessonProgress.lessonId, completedAt: lessonProgress.completedAt, title: lessons.title })
          .from(lessonProgress)
          .innerJoin(lessons, eq(lessons.id, lessonProgress.lessonId))
          .where(eq(lessonProgress.userId, u.id))
          .orderBy(desc(lessonProgress.completedAt))
          .limit(5),
      ]);

      const correct = exAttempts.filter((a) => a.isCorrect).length;
      const recommendations: { title: string; body: string; href: string }[] = [];
      const weak = attempts.filter((a) => a.percentage < 50);
      if (weak.length) {
        recommendations.push({
          title: "Reforça as matérias com resultados mais baixos",
          body: `A última avaliação «${weak[0].title}» ficou em ${Math.round(weak[0].percentage)}%. Revê as resoluções e pratica na Sala de Exercícios.`,
          href: "/exercicios",
        });
      }
      const difficulty = mem.find((m) => m.kind === "dificuldade");
      if (difficulty) {
        recommendations.push({
          title: `Dificuldade registada: ${difficulty.topic}`,
          body: difficulty.summary,
          href: "/ia",
        });
      }
      const inProgress = enr.filter((e) => e.status === "active");
      if (inProgress.length) {
        recommendations.push({
          title: "Continua o teu curso",
          body: `«${inProgress[0].title}» está a ${inProgress[0].progress}%. Retoma a lição seguinte.`,
          href: `/cursos/${inProgress[0].courseId}`,
        });
      }
      if (!recommendations.length) {
        recommendations.push({
          title: "Começa pelo Educa IA",
          body: "Faz uma pergunta sobre a matéria que estás a estudar e recebe excertos verificados dos documentos aprovados.",
          href: "/ia",
        });
      }

      return {
        greetingName: u.profile?.fullName?.split(" ")[0] ?? "estudante",
        summary: {
          coursesInProgress: inProgress.length,
          coursesCompleted: enr.filter((e) => e.status === "completed").length,
          testsDone: attempts.length,
          exercisesDone: exAttempts.length,
          exercisesCorrectPct: exAttempts.length ? Math.round((correct / exAttempts.length) * 100) : null,
          certificates: certs.length,
        },
        courses: enr.slice(0, 6),
        recentResults: attempts,
        recentLessons,
        memory: mem.map((m) => ({ id: m.id, kind: m.kind, topic: m.topic, summary: m.summary, lastStudiedAt: m.lastStudiedAt })),
        recommendations,
        subscription: u.subscription,
        verified: u.emailVerified || u.phoneVerified,
      };
    },
  },
  {
    method: "GET" as const,
    path: "/progress",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const [enr, attempts, exRows, certs, goals, lessonRows, posts] = await Promise.all([
        db
          .select({
            courseId: enrollments.courseId,
            progress: enrollments.progress,
            status: enrollments.status,
            enrolledAt: enrollments.enrolledAt,
            completedAt: enrollments.completedAt,
            title: courses.title,
          })
          .from(enrollments)
          .innerJoin(courses, eq(courses.id, enrollments.courseId))
          .where(eq(enrollments.userId, u.id))
          .orderBy(desc(enrollments.enrolledAt)),
        db
          .select({
            id: assessmentAttempts.id,
            percentage: assessmentAttempts.percentage,
            score: assessmentAttempts.score,
            maxScore: assessmentAttempts.maxScore,
            submittedAt: assessmentAttempts.submittedAt,
            needsHumanReview: assessmentAttempts.needsHumanReview,
            title: assessments.title,
            kind: assessments.kind,
            subjectId: assessments.subjectId,
          })
          .from(assessmentAttempts)
          .innerJoin(assessments, eq(assessments.id, assessmentAttempts.assessmentId))
          .where(and(eq(assessmentAttempts.userId, u.id), eq(assessmentAttempts.status, "submitted")))
          .orderBy(desc(assessmentAttempts.submittedAt)),
        db
          .select({
            isCorrect: exerciseAttempts.isCorrect,
            createdAt: exerciseAttempts.createdAt,
            subjectId: exercises.subjectId,
            title: exercises.title,
          })
          .from(exerciseAttempts)
          .innerJoin(exercises, eq(exercises.id, exerciseAttempts.exerciseId))
          .where(eq(exerciseAttempts.userId, u.id))
          .orderBy(desc(exerciseAttempts.createdAt)),
        db.select().from(certificates).where(eq(certificates.userId, u.id)).orderBy(desc(certificates.issuedAt)),
        db
          .select()
          .from(aiMemory)
          .where(and(eq(aiMemory.userId, u.id), inArray(aiMemory.kind, ["objectivo", "dificuldade"])))
          .orderBy(desc(aiMemory.lastStudiedAt)),
        db
          .select({ completedAt: lessonProgress.completedAt, title: lessons.title })
          .from(lessonProgress)
          .innerJoin(lessons, eq(lessons.id, lessonProgress.lessonId))
          .where(eq(lessonProgress.userId, u.id))
          .orderBy(desc(lessonProgress.completedAt))
          .limit(20),
        db
          .select({ createdAt: communityPosts.createdAt, title: communityPosts.title })
          .from(communityPosts)
          .where(eq(communityPosts.userId, u.id))
          .orderBy(desc(communityPosts.createdAt))
          .limit(10),
      ]);

      const subjectRows = await db.select().from(subjects);
      const bySubject = new Map<number, { name: string; tests: number[]; exCorrect: number; exTotal: number }>();
      const ensure = (id: number | null) => {
        if (!id) return null;
        if (!bySubject.has(id)) {
          bySubject.set(id, { name: subjectRows.find((s) => s.id === id)?.name ?? "Disciplina", tests: [], exCorrect: 0, exTotal: 0 });
        }
        return bySubject.get(id)!;
      };
      for (const a of attempts) ensure(a.subjectId)?.tests.push(a.percentage);
      for (const e of exRows) {
        const s = ensure(e.subjectId);
        if (s) {
          s.exTotal++;
          if (e.isCorrect) s.exCorrect++;
        }
      }
      const subjectsEvolution = Array.from(bySubject.values()).map((s) => ({
        name: s.name,
        tests: s.tests,
        average: s.tests.length ? Math.round(s.tests.reduce((a, b) => a + b, 0) / s.tests.length) : null,
        exercisesAccuracy: s.exTotal ? Math.round((s.exCorrect / s.exTotal) * 100) : null,
        exercisesTotal: s.exTotal,
      }));

      const activity = [
        ...lessonRows.map((l) => ({ type: "lição", title: l.title, at: l.completedAt })),
        ...exRows.slice(0, 20).map((e) => ({ type: "exercício", title: e.title, at: e.createdAt })),
        ...attempts.map((a) => ({ type: "avaliação", title: a.title, at: a.submittedAt })),
        ...posts.map((p) => ({ type: "comunidade", title: p.title, at: p.createdAt })),
      ]
        .filter((a) => a.at)
        .sort((a, b) => new Date(b.at as Date).getTime() - new Date(a.at as Date).getTime())
        .slice(0, 25);

      return {
        courses: enr,
        tests: attempts,
        exercises: {
          total: exRows.length,
          correct: exRows.filter((e) => e.isCorrect).length,
          recent: exRows.slice(0, 10),
        },
        subjects: subjectsEvolution,
        activity,
        certificates: certs,
        goals,
      };
    },
  },
  {
    method: "PUT" as const,
    path: "/profile",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const data = profileSchema.parse(c.body);
      const isMinor = isMinorAgeGroup(data.ageGroup);
      await db
        .update(profiles)
        .set({
          fullName: data.fullName,
          ageGroup: data.ageGroup ?? null,
          isMinor,
          province: data.province || null,
          district: data.district ?? null,
          school: data.school ?? null,
          educationLevel: data.educationLevel || null,
          gradeOrCourse: data.gradeOrCourse ?? null,
          institution: data.institution ?? null,
          interests: data.interests,
          guardianEmail: data.guardianEmail || null,
          guardianConsent: data.guardianConsent,
          language: data.language,
          lowData: data.lowData,
          memoryEnabled: data.memoryEnabled,
          notifPrefs: data.notifPrefs,
          updatedAt: new Date(),
        })
        .where(eq(profiles.userId, u.id));
      await audit({ actorId: u.id, action: "perfil_actualizado", targetType: "user", targetId: u.id, ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "POST" as const,
    path: "/account/password",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const data = changePasswordSchema.parse(c.body);
      const [row] = await db.select().from(users).where(eq(users.id, u.id)).limit(1);
      if (!row || !(await verifyPassword(data.currentPassword, row.passwordHash))) {
        throw new ApiError(400, "A palavra-passe actual está incorrecta");
      }
      await db
        .update(users)
        .set({ passwordHash: await hashPassword(data.newPassword), updatedAt: new Date() })
        .where(eq(users.id, u.id));
      await audit({ actorId: u.id, action: "palavra_passe_alterada", targetType: "user", targetId: u.id, ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "GET" as const,
    path: "/account/export",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const [enr, attempts, ex, certs, mem, posts] = await Promise.all([
        db.select().from(enrollments).where(eq(enrollments.userId, u.id)),
        db.select().from(assessmentAttempts).where(eq(assessmentAttempts.userId, u.id)),
        db.select().from(exerciseAttempts).where(eq(exerciseAttempts.userId, u.id)),
        db.select().from(certificates).where(eq(certificates.userId, u.id)),
        db.select().from(aiMemory).where(eq(aiMemory.userId, u.id)),
        db.select().from(communityPosts).where(eq(communityPosts.userId, u.id)),
      ]);
      await audit({ actorId: u.id, action: "exportacao_dados", targetType: "user", targetId: u.id, ip: c.ip });
      return {
        exportedAt: new Date().toISOString(),
        account: { email: u.email, phone: u.phone, role: u.role, createdAt: null },
        profile: u.profile,
        enrollments: enr,
        assessmentAttempts: attempts,
        exerciseAttempts: ex,
        certificates: certs,
        academicMemory: mem,
        communityPosts: posts,
      };
    },
  },
  {
    method: "GET" as const,
    path: "/account/sessions",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const rows = await db
        .select({
          id: sessions.id,
          userAgent: sessions.userAgent,
          ip: sessions.ip,
          createdAt: sessions.createdAt,
          lastSeenAt: sessions.lastSeenAt,
          expiresAt: sessions.expiresAt,
        })
        .from(sessions)
        .where(and(eq(sessions.userId, u.id), isNull(sessions.revokedAt)))
        .orderBy(desc(sessions.lastSeenAt));
      return { sessions: rows.map((r) => ({ ...r, current: r.id === u.sessionId })) };
    },
  },
  {
    method: "DELETE" as const,
    path: "/account/sessions/:id",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const id = Number(c.params.id);
      await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.id, id), eq(sessions.userId, u.id)));
      if (id === u.sessionId) c.clearCookie?.("em_session");
      await audit({ actorId: u.id, action: "sessao_encerrada", targetType: "session", targetId: id, ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "POST" as const,
    path: "/account/sessions/revoke-others",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      await db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.userId, u.id), sql`${sessions.id} <> ${u.sessionId}`));
      await audit({ actorId: u.id, action: "sessoes_outras_encerradas", ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "DELETE" as const,
    path: "/account",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const password = String(c.body?.password ?? "");
      const [row] = await db.select().from(users).where(eq(users.id, u.id)).limit(1);
      if (!row || !(await verifyPassword(password, row.passwordHash))) {
        throw new ApiError(400, "Confirma a palavra-passe para eliminar a conta");
      }
      await db
        .update(users)
        .set({ status: "deleted", email: null, phone: null, updatedAt: new Date() })
        .where(eq(users.id, u.id));
      await db
        .update(profiles)
        .set({
          fullName: "Conta eliminada",
          photoUrl: null,
          province: null,
          district: null,
          school: null,
          guardianEmail: null,
          interests: [],
          updatedAt: new Date(),
        })
        .where(eq(profiles.userId, u.id));
      await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.userId, u.id));
      c.clearCookie?.("em_session");
      await audit({ actorId: u.id, action: "conta_eliminada", targetType: "user", targetId: u.id, ip: c.ip });
      return { ok: true };
    },
  },
  {
    method: "GET" as const,
    path: "/notifications",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const rows = await db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, u.id))
        .orderBy(desc(notifications.createdAt))
        .limit(60);
      const prefs = u.profile?.notifPrefs ?? { emailNonEssential: true, inAppNonEssential: true };
      const visible = rows.filter((n) => n.essential || prefs.inAppNonEssential);
      return { notifications: visible, unread: visible.filter((n) => !n.readAt).length };
    },
  },
  {
    method: "POST" as const,
    path: "/notifications/:id/read",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      await db
        .update(notifications)
        .set({ readAt: new Date() })
        .where(and(eq(notifications.id, Number(c.params.id)), eq(notifications.userId, u.id)));
      return { ok: true };
    },
  },
  {
    method: "POST" as const,
    path: "/notifications/read-all",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      await db
        .update(notifications)
        .set({ readAt: new Date() })
        .where(and(eq(notifications.userId, u.id), isNull(notifications.readAt)));
      return { ok: true };
    },
  },
  // ── Memória académica ──
  {
    method: "GET" as const,
    path: "/memory",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const rows = await db
        .select()
        .from(aiMemory)
        .where(eq(aiMemory.userId, u.id))
        .orderBy(desc(aiMemory.lastStudiedAt))
        .limit(100);
      return { memory: rows, enabled: u.profile?.memoryEnabled ?? true };
    },
  },
  {
    method: "POST" as const,
    path: "/memory",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const data = memorySchema.parse(c.body);
      const [row] = await db
        .insert(aiMemory)
        .values({ userId: u.id, kind: data.kind, topic: data.topic, summary: data.summary, subjectId: data.subjectId ?? null })
        .returning();
      return { memory: row };
    },
  },
  {
    method: "DELETE" as const,
    path: "/memory/:id",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      await db.delete(aiMemory).where(and(eq(aiMemory.id, Number(c.params.id)), eq(aiMemory.userId, u.id)));
      return { ok: true };
    },
  },
  {
    method: "DELETE" as const,
    path: "/memory",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      await db.delete(aiMemory).where(eq(aiMemory.userId, u.id));
      await audit({ actorId: u.id, action: "memoria_apagada", targetType: "user", targetId: u.id, ip: c.ip });
      return { ok: true };
    },
  },
  // ── Ficheiros ──
  {
    method: "POST" as const,
    path: "/uploads",
    auth: true,
    rate: { limit: 20, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const form = c.body as FormData;
      const file = form.get("file");
      const purpose = String(form.get("purpose") ?? "");
      if (!(file instanceof File)) throw new ApiError(400, "Selecciona um ficheiro");
      const allowed = ["ai_image", "ai_document", "community", "tutor_application", "profile", "library"];
      if (!allowed.includes(purpose)) throw new ApiError(400, "Finalidade de ficheiro inválida");
      if (purpose === "library" && u.role !== "admin") throw new ApiError(403, "Apenas administradores");
      if (purpose === "ai_image" && !file.type.startsWith("image/")) throw new ApiError(400, "Envia uma imagem (JPG, PNG ou WebP)");
      const buffer = Buffer.from(await file.arrayBuffer());
      try {
        const row = await saveUpload({
          ownerId: u.id,
          purpose,
          fileName: file.name,
          mime: file.type,
          buffer,
          visibility: purpose === "community" ? "community" : purpose === "tutor_application" ? "admin" : "private",
        });
        return { id: row.id, url: `/api/files/${row.id}`, mime: row.mime, name: row.fileName, size: row.size };
      } catch (e) {
        throw new ApiError(400, (e as Error).message);
      }
    },
  },
  {
    method: "GET" as const,
    path: "/files/:id",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const found = await readUpload(Number(c.params.id));
      if (!found) throw new ApiError(404, "Ficheiro não encontrado");
      const { row, buffer } = found;
      const allowed = row.ownerId === u.id || u.role === "admin" || row.visibility === "community";
      if (!allowed) throw new ApiError(403, "Não tens acesso a este ficheiro");
      return new Response(new Uint8Array(buffer), {
        headers: {
          "Content-Type": row.mime,
          "Content-Length": String(buffer.byteLength),
          "Cache-Control": "private, max-age=3600",
          "Content-Disposition": `inline; filename="${row.fileName.replace(/"/g, "")}"`,
        },
      });
    },
  },
];
