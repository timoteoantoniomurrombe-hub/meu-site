/** Comunidade Académica e Centro de Explicações. */
import { db } from "@/db";
import {
  communityComments,
  communityPosts,
  grades,
  profiles,
  reports,
  subjects,
  tutorApplications,
  tutorMessages,
  tutorReviews,
  tutors,
  userBlocks,
} from "@/db/schema";
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { ApiError, requireAuth, type Ctx } from "../http";
import {
  commentSchema,
  postSchema,
  reportSchema,
  tutorApplicationSchema,
  tutorMessageSchema,
  tutorReviewSchema,
} from "@/lib/validation";
import { containsPersonalContact, publicName } from "@/lib/format";
import { intParam, pagination, requireVerified } from "../helpers";
import { audit, notify } from "../services";

async function identities(userIds: number[]) {
  const ids = Array.from(new Set(userIds.filter(Boolean)));
  if (!ids.length) return new Map<number, { name: string; isTutor: boolean; isMinor: boolean }>();
  const [prof, tut] = await Promise.all([
    db.select().from(profiles).where(inArray(profiles.userId, ids)),
    db.select().from(tutors).where(and(inArray(tutors.userId, ids), eq(tutors.status, "active"))),
  ]);
  const map = new Map<number, { name: string; isTutor: boolean; isMinor: boolean }>();
  for (const p of prof) {
    map.set(p.userId, {
      name: publicName(p.fullName, p.isMinor),
      isTutor: tut.some((t) => t.userId === p.userId),
      isMinor: p.isMinor,
    });
  }
  return map;
}

async function blockedIds(userId: number): Promise<number[]> {
  const rows = await db
    .select()
    .from(userBlocks)
    .where(or(eq(userBlocks.blockerId, userId), eq(userBlocks.blockedId, userId)));
  return rows.map((r) => (r.blockerId === userId ? r.blockedId : r.blockerId));
}

const NO_CONTACT = "Por segurança, não partilhes contactos pessoais (telefone, e-mail, redes sociais) em mensagens da plataforma.";

export const communityRoutes = [
  // ───────────── Comunidade ─────────────
  {
    method: "GET" as const,
    path: "/community/posts",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const gradeId = intParam(c.query.get("gradeId"));
      const subjectId = intParam(c.query.get("subjectId"));
      const q = c.query.get("q")?.trim();
      const solved = c.query.get("solved");
      const { size, offset } = pagination(c.query, 20, 50);
      const conds = [eq(communityPosts.status, "visible")];
      if (gradeId) conds.push(eq(communityPosts.gradeId, gradeId));
      if (subjectId) conds.push(eq(communityPosts.subjectId, subjectId));
      if (q) conds.push(or(ilike(communityPosts.title, `%${q}%`), ilike(communityPosts.body, `%${q}%`))!);
      if (solved === "true") conds.push(eq(communityPosts.isSolved, true));
      const blocked = await blockedIds(u.id);
      if (blocked.length) conds.push(sql`${communityPosts.userId} NOT IN (${sql.join(blocked.map((b) => sql`${b}`), sql`, `)})`);
      const rows = await db
        .select({
          id: communityPosts.id,
          userId: communityPosts.userId,
          title: communityPosts.title,
          body: communityPosts.body,
          topic: communityPosts.topic,
          imageUrl: communityPosts.imageUrl,
          isSolved: communityPosts.isSolved,
          createdAt: communityPosts.createdAt,
          gradeName: grades.name,
          subjectName: subjects.name,
        })
        .from(communityPosts)
        .leftJoin(grades, eq(grades.id, communityPosts.gradeId))
        .leftJoin(subjects, eq(subjects.id, communityPosts.subjectId))
        .where(and(...conds))
        .orderBy(desc(communityPosts.createdAt))
        .limit(size)
        .offset(offset);
      const counts = await db
        .select({ postId: communityComments.postId, total: sql<number>`count(*)::int` })
        .from(communityComments)
        .where(eq(communityComments.status, "visible"))
        .groupBy(communityComments.postId);
      const ids = await identities(rows.map((r) => r.userId));
      return {
        posts: rows.map((r) => ({
          ...r,
          author: ids.get(r.userId) ?? { name: "Utilizador", isTutor: false, isMinor: false },
          commentCount: counts.find((x) => x.postId === r.id)?.total ?? 0,
        })),
      };
    },
  },
  {
    method: "GET" as const,
    path: "/community/posts/:id",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const id = Number(c.params.id);
      const [post] = await db.select().from(communityPosts).where(eq(communityPosts.id, id)).limit(1);
      if (!post || (post.status === "hidden" && u.role !== "admin")) throw new ApiError(404, "Publicação não encontrada");
      const comments = await db
        .select()
        .from(communityComments)
        .where(and(eq(communityComments.postId, id), eq(communityComments.status, "visible")))
        .orderBy(communityComments.createdAt);
      const ids = await identities([post.userId, ...comments.map((x) => x.userId)]);
      const { gradeName, subjectName } = {
        gradeName: (await db.select().from(grades).where(eq(grades.id, post.gradeId ?? -1)).limit(1))[0]?.name ?? null,
        subjectName: (await db.select().from(subjects).where(eq(subjects.id, post.subjectId ?? -1)).limit(1))[0]?.name ?? null,
      };
      return {
        post: {
          ...post,
          gradeName,
          subjectName,
          author: ids.get(post.userId) ?? { name: "Utilizador", isTutor: false, isMinor: false },
          canMarkBest: post.userId === u.id || u.role === "admin",
          canDelete: post.userId === u.id || u.role === "admin",
        },
        comments: comments.map((x) => ({
          ...x,
          author: ids.get(x.userId) ?? { name: "Utilizador", isTutor: false, isMinor: false },
          isBest: post.bestCommentId === x.id,
        })),
      };
    },
  },
  {
    method: "POST" as const,
    path: "/community/posts",
    auth: true,
    rate: { limit: 10, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const u = requireVerified(c);
      const data = postSchema.parse(c.body);
      if (containsPersonalContact(`${data.title} ${data.body}`)) throw new ApiError(400, NO_CONTACT, "contacto_pessoal");
      const [row] = await db
        .insert(communityPosts)
        .values({
          userId: u.id,
          title: data.title,
          body: data.body,
          gradeId: data.gradeId ?? null,
          subjectId: data.subjectId ?? null,
          topic: data.topic ?? null,
          imageUrl: data.imageUrl ?? null,
        })
        .returning();
      return { post: row };
    },
  },
  {
    method: "DELETE" as const,
    path: "/community/posts/:id",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const [post] = await db.select().from(communityPosts).where(eq(communityPosts.id, Number(c.params.id))).limit(1);
      if (!post) throw new ApiError(404, "Publicação não encontrada");
      if (post.userId !== u.id && u.role !== "admin") throw new ApiError(403, "Sem permissão");
      await db.delete(communityPosts).where(eq(communityPosts.id, post.id));
      return { ok: true };
    },
  },
  {
    method: "POST" as const,
    path: "/community/posts/:id/comments",
    auth: true,
    rate: { limit: 20, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const u = requireVerified(c);
      const data = commentSchema.parse(c.body);
      if (containsPersonalContact(data.body)) throw new ApiError(400, NO_CONTACT, "contacto_pessoal");
      const [post] = await db.select().from(communityPosts).where(eq(communityPosts.id, Number(c.params.id))).limit(1);
      if (!post || post.status !== "visible") throw new ApiError(404, "Publicação não encontrada");
      const [tutor] = await db
        .select()
        .from(tutors)
        .where(and(eq(tutors.userId, u.id), eq(tutors.status, "active")))
        .limit(1);
      const [row] = await db
        .insert(communityComments)
        .values({ postId: post.id, userId: u.id, body: data.body, imageUrl: data.imageUrl ?? null, isTutor: Boolean(tutor) })
        .returning();
      if (post.userId !== u.id) {
        await notify({
          userId: post.userId,
          type: "resposta_comunidade",
          title: "Nova resposta à tua pergunta",
          body: `A tua publicação «${post.title}» recebeu uma resposta.`,
          link: `/comunidade/${post.id}`,
        });
      }
      return { comment: row };
    },
  },
  {
    method: "POST" as const,
    path: "/community/posts/:id/best/:commentId",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const [post] = await db.select().from(communityPosts).where(eq(communityPosts.id, Number(c.params.id))).limit(1);
      if (!post) throw new ApiError(404, "Publicação não encontrada");
      if (post.userId !== u.id && u.role !== "admin") throw new ApiError(403, "Só o autor da pergunta pode destacar a melhor explicação");
      const commentId = Number(c.params.commentId);
      const [comment] = await db
        .select()
        .from(communityComments)
        .where(and(eq(communityComments.id, commentId), eq(communityComments.postId, post.id)))
        .limit(1);
      if (!comment) throw new ApiError(404, "Comentário não encontrado");
      await db.update(communityPosts).set({ bestCommentId: commentId, isSolved: true }).where(eq(communityPosts.id, post.id));
      if (comment.userId !== u.id) {
        await notify({
          userId: comment.userId,
          type: "melhor_explicacao",
          title: "A tua explicação foi destacada",
          body: `A tua resposta em «${post.title}» foi marcada como a melhor explicação.`,
          link: `/comunidade/${post.id}`,
        });
      }
      return { ok: true };
    },
  },
  {
    method: "POST" as const,
    path: "/community/report",
    auth: true,
    rate: { limit: 10, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const data = reportSchema.parse(c.body);
      const [row] = await db
        .insert(reports)
        .values({ reporterId: u.id, targetType: data.targetType, targetId: data.targetId, reason: data.reason, details: data.details ?? null })
        .returning();
      return { report: row, message: "A denúncia foi registada e será analisada pela moderação." };
    },
  },
  {
    method: "GET" as const,
    path: "/community/blocks",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const rows = await db.select().from(userBlocks).where(eq(userBlocks.blockerId, u.id));
      const ids = await identities(rows.map((r) => r.blockedId));
      return { blocks: rows.map((r) => ({ id: r.id, userId: r.blockedId, name: ids.get(r.blockedId)?.name ?? "Utilizador" })) };
    },
  },
  {
    method: "POST" as const,
    path: "/community/block",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const targetId = Number(c.body?.userId);
      if (!targetId || targetId === u.id) throw new ApiError(400, "Utilizador inválido");
      await db.insert(userBlocks).values({ blockerId: u.id, blockedId: targetId }).onConflictDoNothing();
      return { ok: true };
    },
  },
  {
    method: "DELETE" as const,
    path: "/community/block/:userId",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      await db
        .delete(userBlocks)
        .where(and(eq(userBlocks.blockerId, u.id), eq(userBlocks.blockedId, Number(c.params.userId))));
      return { ok: true };
    },
  },

  // ───────────── Centro de Explicações ─────────────
  {
    method: "GET" as const,
    path: "/tutors",
    auth: true,
    handler: async (c: Ctx) => {
      requireAuth(c);
      const rows = await db.select().from(tutors).where(eq(tutors.status, "active")).orderBy(desc(tutors.ratingAvg));
      return {
        tutors: rows,
        note: "Os explicadores são voluntários e não recebem remuneração pela plataforma.",
      };
    },
  },
  {
    method: "GET" as const,
    path: "/tutors/me",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const [tutor] = await db.select().from(tutors).where(eq(tutors.userId, u.id)).limit(1);
      const applications = await db
        .select()
        .from(tutorApplications)
        .where(eq(tutorApplications.userId, u.id))
        .orderBy(desc(tutorApplications.createdAt));
      return { tutor: tutor ?? null, applications };
    },
  },
  {
    method: "GET" as const,
    path: "/tutors/:id",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const id = Number(c.params.id);
      const [tutor] = await db.select().from(tutors).where(eq(tutors.id, id)).limit(1);
      if (!tutor) throw new ApiError(404, "Explicador não encontrado");
      const reviews = await db
        .select()
        .from(tutorReviews)
        .where(and(eq(tutorReviews.tutorId, id), eq(tutorReviews.status, "published")))
        .orderBy(desc(tutorReviews.createdAt));
      const ids = await identities(reviews.map((r) => r.studentId));
      const [mine] = await db
        .select()
        .from(tutorReviews)
        .where(and(eq(tutorReviews.tutorId, id), eq(tutorReviews.studentId, u.id)))
        .limit(1);
      return {
        tutor,
        reviews: reviews.map((r) => ({ ...r, author: ids.get(r.studentId)?.name ?? "Estudante" })),
        myReview: mine ?? null,
        isOwnProfile: tutor.userId === u.id,
      };
    },
  },
  {
    method: "POST" as const,
    path: "/tutors/apply",
    auth: true,
    rate: { limit: 5, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const u = requireVerified(c);
      const data = tutorApplicationSchema.parse(c.body);
      if (containsPersonalContact(`${data.presentation} ${data.location} ${data.formation}`)) {
        throw new ApiError(400, NO_CONTACT, "contacto_pessoal");
      }
      const [pending] = await db
        .select()
        .from(tutorApplications)
        .where(and(eq(tutorApplications.userId, u.id), eq(tutorApplications.status, "pending")))
        .limit(1);
      if (pending) throw new ApiError(409, "Já tens uma candidatura pendente");
      const [row] = await db
        .insert(tutorApplications)
        .values({
          userId: u.id,
          fullName: data.fullName,
          age: data.age,
          location: data.location,
          formation: data.formation,
          experience: data.experience,
          subjects: data.subjects,
          presentation: data.presentation,
          documentsNote: data.documentsNote ?? null,
          documentUrls: data.documentUrls,
          photoUrl: data.photoUrl ?? null,
        })
        .returning();
      await audit({ actorId: u.id, action: "candidatura_explicador", targetType: "tutor_application", targetId: row.id, ip: c.ip });
      return { application: row };
    },
  },
  {
    method: "POST" as const,
    path: "/tutors/:id/review",
    auth: true,
    rate: { limit: 10, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const u = requireVerified(c);
      const data = tutorReviewSchema.parse(c.body);
      if (data.tutorId !== Number(c.params.id)) throw new ApiError(400, "Explicador inválido");
      const [tutor] = await db.select().from(tutors).where(eq(tutors.id, data.tutorId)).limit(1);
      if (!tutor) throw new ApiError(404, "Explicador não encontrado");
      if (tutor.userId === u.id) throw new ApiError(400, "Não podes avaliar o teu próprio perfil");
      if (containsPersonalContact(data.comment ?? "")) throw new ApiError(400, NO_CONTACT, "contacto_pessoal");
      await db
        .insert(tutorReviews)
        .values({
          tutorId: data.tutorId,
          studentId: u.id,
          rating: data.rating,
          comment: data.comment ?? null,
          priorContact: data.priorContact,
        })
        .onConflictDoUpdate({
          target: [tutorReviews.tutorId, tutorReviews.studentId],
          set: { rating: data.rating, comment: data.comment ?? null, priorContact: data.priorContact, createdAt: new Date() },
        });
      const all = await db.select().from(tutorReviews).where(and(eq(tutorReviews.tutorId, data.tutorId), eq(tutorReviews.status, "published")));
      const avg = all.length ? all.reduce((s, r) => s + r.rating, 0) / all.length : 0;
      await db.update(tutors).set({ ratingAvg: Number(avg.toFixed(2)), ratingCount: all.length }).where(eq(tutors.id, data.tutorId));
      return { ok: true };
    },
  },
  {
    method: "GET" as const,
    path: "/tutors/:id/messages",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const tutorId = Number(c.params.id);
      const [tutor] = await db.select().from(tutors).where(eq(tutors.id, tutorId)).limit(1);
      if (!tutor) throw new ApiError(404, "Explicador não encontrado");
      const isTutorUser = tutor.userId === u.id;
      const studentId = isTutorUser ? intParam(c.query.get("studentId")) : u.id;
      if (!studentId) throw new ApiError(400, "Indica o estudante");
      if (!isTutorUser && studentId !== u.id && u.role !== "admin") throw new ApiError(403, "Sem permissão");
      const rows = await db
        .select()
        .from(tutorMessages)
        .where(and(eq(tutorMessages.tutorId, tutorId), eq(tutorMessages.studentId, studentId)))
        .orderBy(tutorMessages.createdAt)
        .limit(200);
      return {
        messages: rows.map((m) => ({ ...m, mine: m.senderId === u.id })),
        safetyNote:
          "As mensagens ficam registadas para moderação. Nunca partilhes contactos pessoais nem aceites encontros fora da plataforma.",
      };
    },
  },
  {
    method: "POST" as const,
    path: "/tutors/messages",
    auth: true,
    rate: { limit: 30, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const u = requireVerified(c);
      const data = tutorMessageSchema.parse(c.body);
      const [tutor] = await db.select().from(tutors).where(eq(tutors.id, data.tutorId)).limit(1);
      if (!tutor || tutor.status !== "active") throw new ApiError(404, "Explicador não encontrado");
      const isTutorUser = tutor.userId === u.id;
      const studentId = isTutorUser ? data.studentId : u.id;
      if (!studentId) throw new ApiError(400, "Indica o estudante");
      if (containsPersonalContact(data.body)) throw new ApiError(400, NO_CONTACT, "contacto_pessoal");
      const [studentProfile] = await db.select().from(profiles).where(eq(profiles.userId, studentId)).limit(1);
      const flagged = Boolean(studentProfile?.isMinor);
      const [row] = await db
        .insert(tutorMessages)
        .values({
          tutorId: tutor.id,
          studentId,
          senderId: u.id,
          body: data.body,
          flagged,
          flagReason: flagged ? "Conversa com estudante menor — monitorização de segurança." : null,
        })
        .returning();
      const recipient = isTutorUser ? studentId : tutor.userId;
      if (recipient) {
        await notify({
          userId: recipient,
          type: "mensagem_explicador",
          title: "Nova mensagem no Centro de Explicações",
          body: "Tens uma nova mensagem. As conversas são monitorizadas para segurança.",
          link: `/explicacoes/${tutor.id}`,
        });
      }
      return { message: row };
    },
  },
];
