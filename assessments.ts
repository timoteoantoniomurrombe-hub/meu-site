/** Sala de Exercícios e Centro de Exames: listagens, tentativas e correcção automática. */
import { db } from "@/db";
import {
  aiMemory,
  assessmentAnswers,
  assessmentAttempts,
  assessmentQuestions,
  assessments,
  certificates as certificatesTable,
  exerciseAttempts,
  exercises,
  grades,
  subjects,
} from "@/db/schema";
import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { ApiError, requireAuth, requireSubscription, type Ctx } from "../http";
import { assessmentSubmitSchema, exerciseAttemptSchema } from "@/lib/validation";
import { gradeObjective, type QuestionType } from "@/lib/format";
import { intParam, issueCertificate, namesFor } from "../helpers";
import { getAIProvider, estimateCost } from "../ai/provider";
import { aiUsageLogs } from "@/db/schema";

export const assessmentRoutes = [
  // ───────────── Sala de Exercícios ─────────────
  {
    method: "GET" as const,
    path: "/exercises",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const gradeId = intParam(c.query.get("gradeId"));
      const subjectId = intParam(c.query.get("subjectId"));
      const q = c.query.get("q")?.trim();
      const conds = [eq(exercises.status, "published")];
      if (gradeId) conds.push(eq(exercises.gradeId, gradeId));
      if (subjectId) conds.push(eq(exercises.subjectId, subjectId));
      if (q) conds.push(or(ilike(exercises.topic, `%${q}%`), ilike(exercises.title, `%${q}%`))!);
      const rows = await db
        .select({
          id: exercises.id,
          topic: exercises.topic,
          title: exercises.title,
          statement: exercises.statement,
          type: exercises.type,
          options: exercises.options,
          difficulty: exercises.difficulty,
          isDemo: exercises.isDemo,
          gradeName: grades.name,
          subjectName: subjects.name,
        })
        .from(exercises)
        .leftJoin(grades, eq(grades.id, exercises.gradeId))
        .leftJoin(subjects, eq(subjects.id, exercises.subjectId))
        .where(and(...conds))
        .orderBy(exercises.difficulty, desc(exercises.createdAt))
        .limit(100);
      const mine = await db
        .select()
        .from(exerciseAttempts)
        .where(eq(exerciseAttempts.userId, u.id))
        .orderBy(desc(exerciseAttempts.createdAt));
      return {
        exercises: rows.map((r) => ({ ...r, lastAttempt: mine.find((m) => m.exerciseId === r.id) ?? null })),
        solutionAccess: Boolean(u.subscription),
      };
    },
  },
  {
    method: "GET" as const,
    path: "/exercises/:id",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const [row] = await db.select().from(exercises).where(eq(exercises.id, Number(c.params.id))).limit(1);
      if (!row) throw new ApiError(404, "Exercício não encontrado");
      const { gradeName, subjectName } = await namesFor(row.gradeId, row.subjectId);
      const attempts = await db
        .select()
        .from(exerciseAttempts)
        .where(and(eq(exerciseAttempts.userId, u.id), eq(exerciseAttempts.exerciseId, row.id)))
        .orderBy(desc(exerciseAttempts.createdAt));
      const unlocked = Boolean(u.subscription);
      return {
        exercise: {
          ...row,
          gradeName,
          subjectName,
          solutionSteps: unlocked ? row.solutionSteps : null,
          explanation: unlocked ? row.explanation : null,
          correctAnswer: unlocked || attempts.some((a) => a.isCorrect) ? row.correctAnswer : null,
          solutionLocked: !unlocked,
        },
        attempts,
      };
    },
  },
  {
    method: "POST" as const,
    path: "/exercises/:id/attempt",
    auth: true,
    rate: { limit: 40, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const data = exerciseAttemptSchema.parse(c.body);
      const [ex] = await db.select().from(exercises).where(eq(exercises.id, Number(c.params.id))).limit(1);
      if (!ex) throw new ApiError(404, "Exercício não encontrado");
      const graded = gradeObjective(ex.type as QuestionType, data.answer, ex.correctAnswer);
      const isCorrect = graded?.correct ?? false;
      const needsReview = graded ? graded.needsReview : true;
      const feedback = needsReview
        ? "Esta resposta exige avaliação humana. A tua resposta ficou registada e será revista."
        : isCorrect
          ? "Correcto! Vê a resolução passo a passo para confirmar o raciocínio."
          : "Ainda não está correcto. Tenta novamente e consulta a resolução passo a passo.";
      const [attempt] = await db
        .insert(exerciseAttempts)
        .values({ userId: u.id, exerciseId: ex.id, answer: data.answer, isCorrect, feedback })
        .returning();
      if (!isCorrect && (u.profile?.memoryEnabled ?? true)) {
        const existing = await db
          .select()
          .from(aiMemory)
          .where(and(eq(aiMemory.userId, u.id), eq(aiMemory.kind, "dificuldade"), eq(aiMemory.topic, ex.topic)))
          .limit(1);
        if (existing[0]) {
          await db
            .update(aiMemory)
            .set({ summary: `Errou um exercício sobre «${ex.title}».`, lastStudiedAt: new Date() })
            .where(eq(aiMemory.id, existing[0].id));
        } else {
          await db.insert(aiMemory).values({
            userId: u.id,
            kind: "dificuldade",
            topic: ex.topic,
            summary: `Errou um exercício sobre «${ex.title}». Recomenda-se prática adicional.`,
            subjectId: ex.subjectId,
          });
        }
      }
      const unlocked = Boolean(u.subscription);
      return {
        attempt,
        isCorrect,
        needsReview,
        feedback,
        solution: unlocked ? { steps: ex.solutionSteps, explanation: ex.explanation, correctAnswer: ex.correctAnswer } : null,
        solutionLocked: !unlocked,
      };
    },
  },

  // ───────────── Centro de Exames / Avaliações ─────────────
  {
    method: "GET" as const,
    path: "/assessments",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const kind = c.query.get("kind");
      const gradeId = intParam(c.query.get("gradeId"));
      const subjectId = intParam(c.query.get("subjectId"));
      const year = intParam(c.query.get("year"));
      const q = c.query.get("q")?.trim();
      const conds = [eq(assessments.status, "published")];
      if (kind) conds.push(eq(assessments.kind, kind));
      if (gradeId) conds.push(eq(assessments.gradeId, gradeId));
      if (subjectId) conds.push(eq(assessments.subjectId, subjectId));
      if (year) conds.push(eq(assessments.year, year));
      if (q) conds.push(ilike(assessments.title, `%${q}%`));
      const rows = await db
        .select({
          id: assessments.id,
          slug: assessments.slug,
          title: assessments.title,
          description: assessments.description,
          kind: assessments.kind,
          topic: assessments.topic,
          year: assessments.year,
          durationMinutes: assessments.durationMinutes,
          isOfficial: assessments.isOfficial,
          isAiGenerated: assessments.isAiGenerated,
          isDemo: assessments.isDemo,
          gradeName: grades.name,
          subjectName: subjects.name,
        })
        .from(assessments)
        .leftJoin(grades, eq(grades.id, assessments.gradeId))
        .leftJoin(subjects, eq(subjects.id, assessments.subjectId))
        .where(and(...conds))
        .orderBy(desc(assessments.year), desc(assessments.createdAt));
      const counts = await db
        .select({ assessmentId: assessmentQuestions.assessmentId, total: sql<number>`count(*)::int` })
        .from(assessmentQuestions)
        .groupBy(assessmentQuestions.assessmentId);
      const mine = await db
        .select()
        .from(assessmentAttempts)
        .where(and(eq(assessmentAttempts.userId, u.id), eq(assessmentAttempts.status, "submitted")));
      return {
        assessments: rows.map((r) => {
          const attempts = mine.filter((m) => m.assessmentId === r.id);
          return {
            ...r,
            questionCount: counts.find((x) => x.assessmentId === r.id)?.total ?? 0,
            attempts: attempts.length,
            bestPercentage: attempts.length ? Math.max(...attempts.map((a) => a.percentage)) : null,
          };
        }),
      };
    },
  },
  {
    method: "GET" as const,
    path: "/assessments/:id",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const id = Number(c.params.id);
      const [a] = await db.select().from(assessments).where(eq(assessments.id, id)).limit(1);
      if (!a || (a.status !== "published" && u.role !== "admin")) throw new ApiError(404, "Avaliação não encontrada");
      const questions = await db
        .select()
        .from(assessmentQuestions)
        .where(eq(assessmentQuestions.assessmentId, id))
        .orderBy(asc(assessmentQuestions.order));
      const attempts = await db
        .select()
        .from(assessmentAttempts)
        .where(and(eq(assessmentAttempts.assessmentId, id), eq(assessmentAttempts.userId, u.id)))
        .orderBy(desc(assessmentAttempts.startedAt));
      const { gradeName, subjectName } = await namesFor(a.gradeId, a.subjectId);
      const showAnswers = u.role === "admin" || attempts.some((x) => x.status === "submitted");
      return {
        assessment: { ...a, gradeName, subjectName, requiresSubscription: a.kind === "simulacao" },
        questions: questions.map((q) => ({
          id: q.id,
          order: q.order,
          type: q.type,
          prompt: q.prompt,
          options: q.options,
          points: q.points,
          ...(showAnswers ? { correctAnswer: q.correctAnswer, explanation: q.explanation, criteria: q.criteria } : {}),
        })),
        attempts,
      };
    },
  },
  {
    method: "POST" as const,
    path: "/assessments/:id/start",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const id = Number(c.params.id);
      const [a] = await db.select().from(assessments).where(and(eq(assessments.id, id), eq(assessments.status, "published"))).limit(1);
      if (!a) throw new ApiError(404, "Avaliação não encontrada");
      if (a.kind === "simulacao") requireSubscription(c);
      const [attempt] = await db.insert(assessmentAttempts).values({ assessmentId: id, userId: u.id }).returning();
      const questions = await db
        .select({
          id: assessmentQuestions.id,
          order: assessmentQuestions.order,
          type: assessmentQuestions.type,
          prompt: assessmentQuestions.prompt,
          options: assessmentQuestions.options,
          points: assessmentQuestions.points,
        })
        .from(assessmentQuestions)
        .where(eq(assessmentQuestions.assessmentId, id))
        .orderBy(asc(assessmentQuestions.order));
      return { attempt, assessment: a, questions };
    },
  },
  {
    method: "POST" as const,
    path: "/assessments/:id/submit",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const assessmentId = Number(c.params.id);
      const data = assessmentSubmitSchema.parse(c.body);
      const [attempt] = await db
        .select()
        .from(assessmentAttempts)
        .where(and(eq(assessmentAttempts.id, data.attemptId), eq(assessmentAttempts.userId, u.id)))
        .limit(1);
      if (!attempt || attempt.assessmentId !== assessmentId) throw new ApiError(404, "Tentativa não encontrada");
      if (attempt.status === "submitted") throw new ApiError(400, "Esta tentativa já foi entregue");
      const [a] = await db.select().from(assessments).where(eq(assessments.id, assessmentId)).limit(1);
      if (!a) throw new ApiError(404, "Avaliação não encontrada");
      const questions = await db
        .select()
        .from(assessmentQuestions)
        .where(eq(assessmentQuestions.assessmentId, assessmentId))
        .orderBy(asc(assessmentQuestions.order));
      const provider = getAIProvider();
      let score = 0;
      let maxScore = 0;
      let needsHumanReview = false;
      const results: Array<Record<string, unknown>> = [];

      for (const q of questions) {
        maxScore += q.points;
        const given = data.answers.find((x) => x.questionId === q.id)?.answer ?? "";
        let isCorrect = false;
        let awarded = 0;
        let needsReview = false;
        let feedback = "";
        if (q.type === "open") {
          needsReview = true;
          if (provider.configured && given.trim().length > 2) {
            const t0 = Date.now();
            try {
              const res = await provider.chat(
                [
                  {
                    role: "system",
                    content:
                      "És um corretor do EDUCA MOZ. Avalia a resposta do estudante segundo os critérios. Responde APENAS com JSON: {\"score\": número, \"feedback\": \"...\"}. A avaliação é indicativa e será revista por uma pessoa.",
                  },
                  {
                    role: "user",
                    content: `Pergunta: ${q.prompt}\nCritérios: ${q.criteria ?? "Resposta correcta e fundamentada."}\nResposta esperada: ${q.correctAnswer}\nCotação máxima: ${q.points}\nResposta do estudante: ${given}`,
                  },
                ],
                { temperature: 0.1, maxTokens: 400 },
              );
              const start = res.text.indexOf("{");
              const end = res.text.lastIndexOf("}");
              const parsed = start >= 0 && end > start ? JSON.parse(res.text.slice(start, end + 1)) : null;
              awarded = Math.max(0, Math.min(q.points, Number(parsed?.score) || 0));
              feedback = `${String(parsed?.feedback ?? "Avaliação automática.")} (Avaliação automática indicativa — sujeita a revisão humana.)`;
              await db.insert(aiUsageLogs).values({
                userId: u.id,
                provider: process.env.AI_PROVIDER || "openai",
                model: res.model,
                operation: "chat",
                tokensIn: res.tokensIn,
                tokensOut: res.tokensOut,
                estimatedCostUsd: estimateCost(res.tokensIn, res.tokensOut),
                status: "ok",
                durationMs: Date.now() - t0,
              });
            } catch {
              feedback = "Não foi possível avaliar automaticamente. A resposta aguarda revisão humana.";
            }
          } else {
            feedback = "As respostas de desenvolvimento são corrigidas por uma pessoa. A tua resposta aguarda revisão.";
          }
        } else {
          const graded = gradeObjective(q.type as QuestionType, given, q.correctAnswer);
          if (!graded) {
            needsReview = true;
            feedback = "Requer revisão humana.";
          } else {
            isCorrect = graded.correct;
            awarded = graded.correct ? q.points : 0;
            needsReview = graded.needsReview;
            feedback = graded.correct
              ? "Correcto."
              : graded.needsReview
                ? "A resposta não pôde ser comparada automaticamente; requer revisão."
                : `Incorrecto. Resposta correcta: ${q.correctAnswer}.`;
          }
        }
        if (needsReview) needsHumanReview = true;
        score += awarded;
        await db.insert(assessmentAnswers).values({
          attemptId: attempt.id,
          questionId: q.id,
          answer: given,
          isCorrect,
          awardedPoints: awarded,
          feedback,
          needsReview,
        });
        results.push({
          questionId: q.id,
          answer: given,
          isCorrect,
          awardedPoints: awarded,
          maxPoints: q.points,
          feedback,
          needsReview,
          correctAnswer: q.correctAnswer,
          explanation: q.explanation,
          criteria: q.criteria,
        });
      }

      const percentage = maxScore ? Math.round((score / maxScore) * 100) : 0;
      const [updated] = await db
        .update(assessmentAttempts)
        .set({
          status: "submitted",
          submittedAt: new Date(),
          score,
          maxScore,
          percentage,
          needsHumanReview,
          timeSpentSeconds: data.timeSpentSeconds,
        })
        .where(eq(assessmentAttempts.id, attempt.id))
        .returning();

      let certificate = null;
      if (percentage >= 50 && !needsHumanReview) {
        const existing = await db
          .select()
          .from(certificatesTable)
          .where(eq(certificatesTable.userId, u.id));
        if (!existing.some((x) => x.title === a.title)) {
          certificate = await issueCertificate({
            userId: u.id,
            kind: "avaliacao",
            title: a.title,
            description: `Avaliação com aproveitamento (${percentage}%). Certificado emitido pela plataforma EDUCA MOZ; não equivale a um diploma oficial reconhecido pelo Estado.`,
            assessmentAttemptId: attempt.id,
            isDemo: a.isDemo,
          });
        }
      }
      return { attempt: updated, results, certificate };
    },
  },
  {
    method: "GET" as const,
    path: "/my/attempts",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const rows = await db
        .select({
          id: assessmentAttempts.id,
          assessmentId: assessmentAttempts.assessmentId,
          status: assessmentAttempts.status,
          percentage: assessmentAttempts.percentage,
          score: assessmentAttempts.score,
          maxScore: assessmentAttempts.maxScore,
          submittedAt: assessmentAttempts.submittedAt,
          needsHumanReview: assessmentAttempts.needsHumanReview,
          title: assessments.title,
          kind: assessments.kind,
        })
        .from(assessmentAttempts)
        .innerJoin(assessments, eq(assessments.id, assessmentAttempts.assessmentId))
        .where(eq(assessmentAttempts.userId, u.id))
        .orderBy(desc(assessmentAttempts.startedAt))
        .limit(50);
      return { attempts: rows };
    },
  },
];

void inArray;
