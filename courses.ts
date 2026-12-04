/** Centro de Cursos: catálogo, matrícula, lições e progresso. */
import { db } from "@/db";
import { courses, enrollments, grades, lessonProgress, lessons, modules, subjects } from "@/db/schema";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { ApiError, requireAuth, type Ctx } from "../http";
import { intParam, issueCertificate } from "../helpers";
import { audit, notify } from "../services";

async function courseLessonIds(courseId: number): Promise<number[]> {
  const rows = await db
    .select({ id: lessons.id })
    .from(lessons)
    .innerJoin(modules, eq(modules.id, lessons.moduleId))
    .where(eq(modules.courseId, courseId));
  return rows.map((r) => r.id);
}

export const courseRoutes = [
  {
    method: "GET" as const,
    path: "/courses",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const gradeId = intParam(c.query.get("gradeId"));
      const subjectId = intParam(c.query.get("subjectId"));
      const q = c.query.get("q")?.trim();
      const conds = [eq(courses.status, "published")];
      if (gradeId) conds.push(eq(courses.gradeId, gradeId));
      if (subjectId) conds.push(eq(courses.subjectId, subjectId));
      if (q) conds.push(sql`(${courses.title} ILIKE ${"%" + q + "%"} OR ${courses.description} ILIKE ${"%" + q + "%"})`);
      const rows = await db
        .select({
          id: courses.id,
          slug: courses.slug,
          title: courses.title,
          description: courses.description,
          level: courses.level,
          category: courses.category,
          isDemo: courses.isDemo,
          isAiAssisted: courses.isAiAssisted,
          gradeName: grades.name,
          subjectName: subjects.name,
        })
        .from(courses)
        .leftJoin(grades, eq(grades.id, courses.gradeId))
        .leftJoin(subjects, eq(subjects.id, courses.subjectId))
        .where(and(...conds))
        .orderBy(desc(courses.publishedAt));
      const mine = await db.select().from(enrollments).where(eq(enrollments.userId, u.id));
      const lessonCounts = await db
        .select({ courseId: modules.courseId, total: sql<number>`count(*)::int` })
        .from(lessons)
        .innerJoin(modules, eq(modules.id, lessons.moduleId))
        .groupBy(modules.courseId);
      return {
        courses: rows.map((r) => ({
          ...r,
          lessons: lessonCounts.find((l) => l.courseId === r.id)?.total ?? 0,
          enrollment: mine.find((m) => m.courseId === r.id) ?? null,
        })),
      };
    },
  },
  {
    method: "GET" as const,
    path: "/courses/:id",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const id = Number(c.params.id);
      const [course] = await db
        .select({
          id: courses.id,
          slug: courses.slug,
          title: courses.title,
          description: courses.description,
          level: courses.level,
          category: courses.category,
          status: courses.status,
          isDemo: courses.isDemo,
          isAiAssisted: courses.isAiAssisted,
          gradeName: grades.name,
          subjectName: subjects.name,
        })
        .from(courses)
        .leftJoin(grades, eq(grades.id, courses.gradeId))
        .leftJoin(subjects, eq(subjects.id, courses.subjectId))
        .where(eq(courses.id, id))
        .limit(1);
      if (!course || (course.status !== "published" && u.role !== "admin")) throw new ApiError(404, "Curso não encontrado");
      const mods = await db.select().from(modules).where(eq(modules.courseId, id)).orderBy(asc(modules.order));
      const ls = mods.length
        ? await db
            .select()
            .from(lessons)
            .where(inArray(lessons.moduleId, mods.map((m) => m.id)))
            .orderBy(asc(lessons.order))
        : [];
      const [enrollment] = await db
        .select()
        .from(enrollments)
        .where(and(eq(enrollments.userId, u.id), eq(enrollments.courseId, id)))
        .limit(1);
      const done = await db.select().from(lessonProgress).where(eq(lessonProgress.userId, u.id));
      const doneIds = new Set(done.map((d) => d.lessonId));
      return {
        course,
        enrollment: enrollment ?? null,
        modules: mods.map((m) => ({
          ...m,
          lessons: ls
            .filter((l) => l.moduleId === m.id)
            .map((l) => ({ id: l.id, title: l.title, order: l.order, completed: doneIds.has(l.id) })),
        })),
        lessons: ls.map((l) => ({ ...l, completed: doneIds.has(l.id) })),
      };
    },
  },
  {
    method: "POST" as const,
    path: "/courses/:id/enroll",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const id = Number(c.params.id);
      const [course] = await db.select().from(courses).where(and(eq(courses.id, id), eq(courses.status, "published"))).limit(1);
      if (!course) throw new ApiError(404, "Curso não encontrado");
      const [existing] = await db
        .select()
        .from(enrollments)
        .where(and(eq(enrollments.userId, u.id), eq(enrollments.courseId, id)))
        .limit(1);
      if (existing) return { enrollment: existing, alreadyEnrolled: true };
      const [row] = await db.insert(enrollments).values({ userId: u.id, courseId: id }).returning();
      await audit({ actorId: u.id, action: "matricula", targetType: "course", targetId: id, ip: c.ip });
      return { enrollment: row };
    },
  },
  {
    method: "POST" as const,
    path: "/lessons/:id/complete",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const lessonId = Number(c.params.id);
      const [lesson] = await db.select().from(lessons).where(eq(lessons.id, lessonId)).limit(1);
      if (!lesson) throw new ApiError(404, "Lição não encontrada");
      const [mod] = await db.select().from(modules).where(eq(modules.id, lesson.moduleId)).limit(1);
      if (!mod) throw new ApiError(404, "Módulo não encontrado");
      const courseId = mod.courseId;
      let [enrollment] = await db
        .select()
        .from(enrollments)
        .where(and(eq(enrollments.userId, u.id), eq(enrollments.courseId, courseId)))
        .limit(1);
      if (!enrollment) {
        [enrollment] = await db.insert(enrollments).values({ userId: u.id, courseId }).returning();
      }
      await db
        .insert(lessonProgress)
        .values({ userId: u.id, lessonId })
        .onConflictDoNothing();
      const allIds = await courseLessonIds(courseId);
      const done = await db
        .select()
        .from(lessonProgress)
        .where(and(eq(lessonProgress.userId, u.id), inArray(lessonProgress.lessonId, allIds.length ? allIds : [-1])));
      const progress = allIds.length ? Math.round((done.length / allIds.length) * 100) : 0;
      const completed = progress >= 100;
      await db
        .update(enrollments)
        .set({
          progress,
          lastLessonId: lessonId,
          status: completed ? "completed" : "active",
          completedAt: completed ? new Date() : null,
        })
        .where(eq(enrollments.id, enrollment.id));

      let certificate = null;
      if (completed) {
        const [course] = await db.select().from(courses).where(eq(courses.id, courseId)).limit(1);
        certificate = await issueCertificate({
          userId: u.id,
          kind: "curso",
          title: course?.title ?? "Curso concluído",
          description: "Conclusão de curso na plataforma EDUCA MOZ. Este certificado é emitido pela plataforma e não equivale a um diploma oficial reconhecido pelo Estado.",
          courseId,
          isDemo: course?.isDemo ?? false,
        });
        await notify({
          userId: u.id,
          type: "curso_concluido",
          title: "Curso concluído!",
          body: `Parabéns! Concluíste «${course?.title}». O certificado já está disponível.`,
          link: "/certificados",
        });
      }
      return { progress, completed, certificate };
    },
  },
  {
    method: "GET" as const,
    path: "/my/courses",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const rows = await db
        .select({
          enrollmentId: enrollments.id,
          progress: enrollments.progress,
          status: enrollments.status,
          enrolledAt: enrollments.enrolledAt,
          completedAt: enrollments.completedAt,
          courseId: courses.id,
          title: courses.title,
          description: courses.description,
          isDemo: courses.isDemo,
        })
        .from(enrollments)
        .innerJoin(courses, eq(courses.id, enrollments.courseId))
        .where(eq(enrollments.userId, u.id))
        .orderBy(desc(enrollments.enrolledAt));
      return { courses: rows };
    },
  },
];
