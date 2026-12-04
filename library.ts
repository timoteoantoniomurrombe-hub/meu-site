/** Biblioteca Digital: catálogo, pedidos de materiais e descarga de documentos autorizados. */
import { db } from "@/db";
import { documentPages, grades, knowledgeDocuments, libraryItems, materialRequests, subjects } from "@/db/schema";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { ApiError, requireAuth, requireSubscription, type Ctx } from "../http";
import { materialRequestSchema } from "@/lib/validation";
import { audit, notify } from "../services";
import { intParam, pagination } from "../helpers";

export const libraryRoutes = [
  {
    method: "GET" as const,
    path: "/library",
    auth: true,
    handler: async (c: Ctx) => {
      requireAuth(c);
      const q = c.query.get("q")?.trim();
      const gradeId = intParam(c.query.get("gradeId"));
      const subjectId = intParam(c.query.get("subjectId"));
      const level = c.query.get("level");
      const category = c.query.get("category");
      const { size, offset } = pagination(c.query, 24, 60);
      const conds = [eq(libraryItems.status, "published")];
      if (q) conds.push(or(ilike(libraryItems.title, `%${q}%`), ilike(libraryItems.author, `%${q}%`))!);
      if (gradeId) conds.push(eq(libraryItems.gradeId, gradeId));
      if (subjectId) conds.push(eq(libraryItems.subjectId, subjectId));
      if (level) conds.push(eq(libraryItems.level, level));
      if (category) conds.push(eq(libraryItems.category, category));
      const rows = await db
        .select({
          id: libraryItems.id,
          title: libraryItems.title,
          author: libraryItems.author,
          publisher: libraryItems.publisher,
          edition: libraryItems.edition,
          year: libraryItems.year,
          level: libraryItems.level,
          category: libraryItems.category,
          language: libraryItems.language,
          license: libraryItems.license,
          description: libraryItems.description,
          isDemo: libraryItems.isDemo,
          fileDocumentId: libraryItems.fileDocumentId,
          gradeName: grades.name,
          subjectName: subjects.name,
          docStatus: knowledgeDocuments.status,
          docPages: knowledgeDocuments.pageCount,
        })
        .from(libraryItems)
        .leftJoin(grades, eq(grades.id, libraryItems.gradeId))
        .leftJoin(subjects, eq(subjects.id, libraryItems.subjectId))
        .leftJoin(knowledgeDocuments, eq(knowledgeDocuments.id, libraryItems.fileDocumentId))
        .where(and(...conds))
        .orderBy(desc(libraryItems.createdAt))
        .limit(size)
        .offset(offset);
      return { items: rows };
    },
  },
  {
    method: "GET" as const,
    path: "/library/requests",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const rows = await db
        .select()
        .from(materialRequests)
        .where(eq(materialRequests.userId, u.id))
        .orderBy(desc(materialRequests.createdAt));
      return { requests: rows };
    },
  },
  {
    method: "POST" as const,
    path: "/library/requests",
    auth: true,
    rate: { limit: 10, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const data = materialRequestSchema.parse(c.body);
      const [row] = await db
        .insert(materialRequests)
        .values({
          userId: u.id,
          title: data.title,
          author: data.author ?? null,
          level: data.level ?? null,
          gradeId: data.gradeId ?? null,
          subjectId: data.subjectId ?? null,
          notes: data.notes ?? null,
        })
        .returning();
      await notify({
        userId: u.id,
        type: "pedido_registado",
        title: "Pedido de material registado",
        body: `O teu pedido «${data.title}» está pendente. A administração irá analisá-lo.`,
        link: "/biblioteca",
      });
      return { request: row };
    },
  },
  {
    method: "GET" as const,
    path: "/documents/:id/download",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireSubscription(c);
      const id = Number(c.params.id);
      const [doc] = await db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.id, id)).limit(1);
      if (!doc) throw new ApiError(404, "Documento não encontrado");
      if (doc.status !== "approved" && u.role !== "admin") {
        throw new ApiError(403, "Este documento ainda não foi aprovado pela administração");
      }
      const safeName = doc.title.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
      if (doc.storagePath) {
        try {
          const buffer = await readFile(doc.storagePath);
          await audit({ actorId: u.id, action: "descarga_documento", targetType: "document", targetId: id, ip: c.ip });
          return new Response(new Uint8Array(buffer), {
            headers: {
              "Content-Type": doc.fileMime || "application/octet-stream",
              "Content-Disposition": `attachment; filename="${safeName}"`,
            },
          });
        } catch {
          throw new ApiError(404, "O ficheiro não está disponível no armazenamento");
        }
      }
      // Documentos sem ficheiro (ex.: conteúdo de demonstração): exporta o texto indexado.
      const pages = await db
        .select()
        .from(documentPages)
        .where(eq(documentPages.documentId, id))
        .orderBy(documentPages.pageNumber, documentPages.chunkIndex);
      const text =
        `${doc.title}\n${doc.author ? `Autor: ${doc.author}\n` : ""}${doc.publisher ? `Editora: ${doc.publisher}\n` : ""}` +
        `${doc.isDemo ? "\nAVISO: documento de demonstração — não é um manual oficial.\n" : ""}\n` +
        pages.map((p) => `--- Página ${p.pageNumber} ---\n${p.content}`).join("\n\n");
      await audit({ actorId: u.id, action: "descarga_documento", targetType: "document", targetId: id, ip: c.ip });
      return new Response(text, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeName}.txt"`,
        },
      });
    },
  },
];

export const _librarySql = sql;
