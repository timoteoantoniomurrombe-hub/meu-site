/** Educa IA: conversas, chat com RAG, imagens, geração de testes e feedback. */
import { db } from "@/db";
import {
  aiConversations,
  aiFeedback,
  aiMemory,
  aiMessages,
  aiUsageLogs,
  assessmentQuestions,
  assessments,
  documentPages,
  knowledgeDocuments,
  uploads,
  type AiSourceRef,
  type AiWebSource,
} from "@/db/schema";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { ApiError, requireAuth, requireSubscription, type Ctx } from "../http";
import { aiChatSchema, aiFeedbackSchema, generateTestSchema } from "@/lib/validation";
import { getAIProvider, estimateCost, webSearch, ProviderNotConfigured, type ChatTurn, type ContentPart } from "../ai/provider";
import { retrieve, extractPdfPages } from "../ai/rag";
import { buildExtractiveAnswer, buildSystemPrompt, verifyCitedPages } from "../ai/prompts";
import { isContinuationIntent, slugify, tokenize } from "@/lib/format";
import { LANGUAGES } from "@/lib/constants";
import { namesFor, requireVerified } from "../helpers";
import { readUpload, webSearchConfigured } from "../services";

async function logUsage(entry: {
  userId: number;
  conversationId?: number | null;
  operation: string;
  status: "ok" | "error" | "not_configured";
  model?: string;
  tokensIn?: number;
  tokensOut?: number;
  error?: string;
  durationMs: number;
}) {
  await db.insert(aiUsageLogs).values({
    userId: entry.userId,
    conversationId: entry.conversationId ?? null,
    provider: process.env.AI_PROVIDER || "openai",
    model: entry.model ?? null,
    operation: entry.operation,
    tokensIn: entry.tokensIn ?? 0,
    tokensOut: entry.tokensOut ?? 0,
    estimatedCostUsd: estimateCost(entry.tokensIn ?? 0, entry.tokensOut ?? 0),
    status: entry.status,
    error: entry.error ?? null,
    durationMs: entry.durationMs,
  });
}

export const aiRoutes = [
  {
    method: "GET" as const,
    path: "/ai/status",
    auth: true,
    handler: async (c: Ctx) => {
      requireAuth(c);
      const provider = getAIProvider();
      const [docs] = await db
        .select({ value: count() })
        .from(knowledgeDocuments)
        .where(eq(knowledgeDocuments.status, "approved"));
      const [pages] = await db
        .select({ value: count() })
        .from(documentPages)
        .innerJoin(knowledgeDocuments, eq(knowledgeDocuments.id, documentPages.documentId))
        .where(eq(knowledgeDocuments.status, "approved"));
      return {
        aiConfigured: provider.configured,
        provider: provider.name,
        model: provider.configured ? provider.model : null,
        webSearchConfigured: webSearchConfigured(),
        visionConfigured: provider.configured,
        approvedDocuments: Number(docs.value),
        indexedSections: Number(pages.value),
        languages: LANGUAGES,
      };
    },
  },
  {
    method: "GET" as const,
    path: "/ai/conversations",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const rows = await db
        .select()
        .from(aiConversations)
        .where(eq(aiConversations.userId, u.id))
        .orderBy(desc(aiConversations.updatedAt))
        .limit(40);
      return { conversations: rows };
    },
  },
  {
    method: "GET" as const,
    path: "/ai/conversations/:id",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const id = Number(c.params.id);
      const [conv] = await db
        .select()
        .from(aiConversations)
        .where(and(eq(aiConversations.id, id), eq(aiConversations.userId, u.id)))
        .limit(1);
      if (!conv) throw new ApiError(404, "Conversa não encontrada");
      const messages = await db
        .select()
        .from(aiMessages)
        .where(eq(aiMessages.conversationId, id))
        .orderBy(aiMessages.createdAt);
      return { conversation: conv, messages };
    },
  },
  {
    method: "DELETE" as const,
    path: "/ai/conversations/:id",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      await db
        .delete(aiConversations)
        .where(and(eq(aiConversations.id, Number(c.params.id)), eq(aiConversations.userId, u.id)));
      return { ok: true };
    },
  },
  {
    method: "POST" as const,
    path: "/ai/chat",
    auth: true,
    rate: { limit: 20, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const u = requireVerified(c);
      const data = aiChatSchema.parse(c.body);
      if (data.mode === "professor") requireSubscription(c);
      const started = Date.now();
      const provider = getAIProvider();

      // Conversa
      let conv = data.conversationId
        ? (
            await db
              .select()
              .from(aiConversations)
              .where(and(eq(aiConversations.id, data.conversationId), eq(aiConversations.userId, u.id)))
              .limit(1)
          )[0]
        : undefined;
      if (!conv) {
        [conv] = await db
          .insert(aiConversations)
          .values({
            userId: u.id,
            title: data.message.slice(0, 70),
            mode: data.mode,
            gradeId: data.gradeId ?? null,
            subjectId: data.subjectId ?? null,
            language: data.language,
          })
          .returning();
      }

      // Anexos do estudante
      const attachmentRows = data.attachmentIds.length
        ? await db
            .select()
            .from(uploads)
            .where(and(inArray(uploads.id, data.attachmentIds), eq(uploads.ownerId, u.id)))
        : [];
      const notes: string[] = [];
      const imageParts: ContentPart[] = [];
      for (const att of attachmentRows) {
        const found = await readUpload(att.id);
        if (!found) continue;
        if (att.mime.startsWith("image/")) {
          const dataUrl = `data:${att.mime};base64,${found.buffer.toString("base64")}`;
          if (provider.configured) {
            const t0 = Date.now();
            try {
              const vision = await provider.vision(
                "Analisa esta imagem de um exercício ou página de manual escolar. 1) Identifica a disciplina e a classe provável. 2) Transcreve o enunciado. 3) Resolve passo a passo. Se a imagem estiver pouco nítida, pede uma fotografia melhor em vez de inventar.",
                dataUrl,
              );
              await logUsage({
                userId: u.id,
                conversationId: conv.id,
                operation: "vision",
                status: "ok",
                model: vision.model,
                tokensIn: vision.tokensIn,
                tokensOut: vision.tokensOut,
                durationMs: Date.now() - t0,
              });
              notes.push(`Análise da imagem «${att.fileName}» (visão computacional):\n${vision.text}`);
              imageParts.push({ type: "image_url", image_url: { url: dataUrl } });
            } catch (e) {
              await logUsage({ userId: u.id, conversationId: conv.id, operation: "vision", status: "error", error: (e as Error).message, durationMs: Date.now() - t0 });
              notes.push(`A imagem «${att.fileName}» não pôde ser analisada: ${(e as Error).message}`);
            }
          } else {
            notes.push(
              `A imagem «${att.fileName}» foi recebida, mas a análise de imagens não está configurada (falta OPENAI_API_KEY). Não foi interpretada.`,
            );
          }
        } else if (att.mime === "application/pdf") {
          try {
            const pages = await extractPdfPages(found.buffer);
            const text = pages.join("\n").slice(0, 3000);
            notes.push(`Documento enviado pelo estudante «${att.fileName}» (não verificado pela administração):\n${text}`);
          } catch {
            notes.push(`Não foi possível extrair texto do PDF «${att.fileName}».`);
          }
        } else {
          notes.push(`Documento enviado pelo estudante «${att.fileName}» (não verificado):\n${found.buffer.toString("utf8").slice(0, 3000)}`);
        }
      }

      // Memória académica
      let memoryContext: string | null = null;
      let continuation: string | null = null;
      const memoryEnabled = u.profile?.memoryEnabled ?? true;
      if (memoryEnabled) {
        const mem = await db
          .select()
          .from(aiMemory)
          .where(eq(aiMemory.userId, u.id))
          .orderBy(desc(aiMemory.lastStudiedAt))
          .limit(6);
        if (mem.length) {
          memoryContext = mem.map((m) => `${m.kind}: ${m.topic} — ${m.summary}`).join("; ");
          if (isContinuationIntent(data.message)) {
            continuation = `Última matéria estudada: «${mem[0].topic}». ${mem[0].summary}`;
          }
        }
      }

      const fullQuestion = [data.message, ...notes].join("\n\n");
      const [userMsg] = await db
        .insert(aiMessages)
        .values({ conversationId: conv.id, role: "user", content: data.message, mode: data.mode })
        .returning();

      // Recuperação (RAG) — apenas documentos aprovados
      let sources: AiSourceRef[] = [];
      try {
        sources = await retrieve(fullQuestion, { gradeId: data.gradeId, subjectId: data.subjectId });
      } catch (e) {
        console.error("[ai] falha na recuperação", e);
      }

      // Pesquisa web (opcional)
      let webSources: AiWebSource[] = [];
      let webNote: string | null = null;
      if (data.webSearch) {
        const t0 = Date.now();
        try {
          webSources = await webSearch(data.message);
          await logUsage({ userId: u.id, conversationId: conv.id, operation: "web_search", status: "ok", durationMs: Date.now() - t0 });
        } catch (e) {
          webNote =
            e instanceof ProviderNotConfigured
              ? "A pesquisa na Internet não está configurada (falta TAVILY_API_KEY)."
              : `A pesquisa na Internet falhou: ${(e as Error).message}`;
          await logUsage({ userId: u.id, conversationId: conv.id, operation: "web_search", status: e instanceof ProviderNotConfigured ? "not_configured" : "error", error: (e as Error).message, durationMs: Date.now() - t0 });
        }
      }

      const { gradeName, subjectName } = await namesFor(data.gradeId, data.subjectId);
      const meta: Record<string, unknown> = {
        aiAvailable: provider.configured,
        language: data.language,
        languageValidated: LANGUAGES.find((l) => l.value === data.language)?.validated ?? false,
        continuation,
        webNote,
        attachmentIds: attachmentRows.map((a) => a.id),
      };

      let answer: string;
      if (provider.configured) {
        const history = await db
          .select()
          .from(aiMessages)
          .where(eq(aiMessages.conversationId, conv.id))
          .orderBy(desc(aiMessages.createdAt))
          .limit(8);
        const turns: ChatTurn[] = [
          {
            role: "system",
            content: buildSystemPrompt({
              mode: data.mode,
              language: data.language,
              gradeName,
              subjectName,
              studentContext: memoryContext,
              sources,
              webSources,
              hasAttachments: attachmentRows.length > 0,
            }),
          },
          ...history
            .reverse()
            .filter((m) => m.id !== userMsg.id)
            .map((m) => ({ role: m.role as "user" | "assistant", content: m.content })),
          {
            role: "user",
            content: imageParts.length ? [{ type: "text", text: fullQuestion }, ...imageParts] : fullQuestion,
          },
        ];
        try {
          const result = await provider.chat(turns, { temperature: data.mode === "professor" ? 0.35 : 0.2 });
          const verified = verifyCitedPages(result.text, sources);
          answer = verified.text;
          meta.model = result.model;
          meta.tokensIn = result.tokensIn;
          meta.tokensOut = result.tokensOut;
          meta.citationWarnings = verified.warnings;
          await logUsage({
            userId: u.id,
            conversationId: conv.id,
            operation: "chat",
            status: "ok",
            model: result.model,
            tokensIn: result.tokensIn,
            tokensOut: result.tokensOut,
            durationMs: Date.now() - started,
          });
        } catch (e) {
          await logUsage({ userId: u.id, conversationId: conv.id, operation: "chat", status: "error", error: (e as Error).message, durationMs: Date.now() - started });
          answer = buildExtractiveAnswer({ question: data.message, mode: data.mode, sources, webSources, continuation });
          meta.aiAvailable = false;
          meta.providerError = (e as Error).message;
        }
      } else {
        answer = buildExtractiveAnswer({ question: data.message, mode: data.mode, sources, webSources, continuation });
        await logUsage({ userId: u.id, conversationId: conv.id, operation: "chat", status: "not_configured", durationMs: Date.now() - started });
      }

      if (notes.length) {
        answer = `> **Anexos do estudante**\n${notes.map((n) => `> ${n.replace(/\n/g, "\n> ")}`).join("\n>\n")}\n\n${answer}`;
      }

      const [assistantMsg] = await db
        .insert(aiMessages)
        .values({
          conversationId: conv.id,
          role: "assistant",
          content: answer,
          mode: data.mode,
          sources,
          webSources,
          meta,
        })
        .returning();

      if (memoryEnabled) {
        const topic = tokenize(data.message).slice(0, 6).join(" ") || data.message.slice(0, 60);
        await db.insert(aiMemory).values({
          userId: u.id,
          kind: "materia",
          topic: topic.slice(0, 160),
          summary: `Pergunta: «${data.message.slice(0, 200)}». ${sources.length ? `Fontes usadas: ${sources.map((s) => `${s.title} (p. ${s.page})`).join("; ")}.` : "Sem fontes aprovadas encontradas."}`,
          subjectId: data.subjectId ?? null,
          conversationId: conv.id,
        });
      }

      await db
        .update(aiConversations)
        .set({ updatedAt: new Date(), mode: data.mode, language: data.language })
        .where(eq(aiConversations.id, conv.id));

      return { conversation: conv, userMessage: userMsg, assistantMessage: assistantMsg };
    },
  },
  {
    method: "POST" as const,
    path: "/ai/feedback",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const data = aiFeedbackSchema.parse(c.body);
      const [msg] = await db
        .select({ id: aiMessages.id, conversationId: aiMessages.conversationId })
        .from(aiMessages)
        .innerJoin(aiConversations, eq(aiConversations.id, aiMessages.conversationId))
        .where(and(eq(aiMessages.id, data.messageId), eq(aiConversations.userId, u.id)))
        .limit(1);
      if (!msg) throw new ApiError(404, "Mensagem não encontrada");
      await db.insert(aiFeedback).values({ messageId: data.messageId, userId: u.id, rating: data.rating, reason: data.reason ?? null });
      return { ok: true };
    },
  },
  {
    method: "POST" as const,
    path: "/ai/image",
    auth: true,
    rate: { limit: 6, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const u = requireSubscription(c);
      const prompt = String(c.body?.prompt ?? "").trim();
      if (prompt.length < 5) throw new ApiError(400, "Descreve a imagem educativa pretendida");
      const provider = getAIProvider();
      const t0 = Date.now();
      if (!provider.configured) {
        await logUsage({ userId: u.id, operation: "image", status: "not_configured", durationMs: 0 });
        throw new ApiError(
          503,
          "A geração de imagens não está configurada. O administrador precisa de definir OPENAI_API_KEY e OPENAI_IMAGE_MODEL.",
          "nao_configurado",
        );
      }
      try {
        const { dataUrl } = await provider.generateImage(
          `Ilustração educativa clara e rigorosa, sem texto enganador: ${prompt}`,
        );
        await logUsage({ userId: u.id, operation: "image", status: "ok", durationMs: Date.now() - t0 });
        return { image: dataUrl, note: "Imagem gerada por IA — verifica o rigor científico antes de a usar." };
      } catch (e) {
        await logUsage({ userId: u.id, operation: "image", status: "error", error: (e as Error).message, durationMs: Date.now() - t0 });
        throw new ApiError(502, `A geração da imagem falhou: ${(e as Error).message}`, "falha_fornecedor");
      }
    },
  },
  {
    method: "POST" as const,
    path: "/ai/generate-test",
    auth: true,
    rate: { limit: 5, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const u = requireSubscription(c);
      const data = generateTestSchema.parse(c.body);
      const provider = getAIProvider();
      if (!provider.configured) {
        throw new ApiError(
          503,
          "A criação automática de testes exige um modelo de linguagem configurado (OPENAI_API_KEY).",
          "nao_configurado",
        );
      }
      const sources = await retrieve(data.topic, { gradeId: data.gradeId, subjectId: data.subjectId });
      const t0 = Date.now();
      try {
        const result = await provider.chat(
          [
            {
              role: "system",
              content:
                "És o EDUCA IA. Cria um teste de prática em JSON válido. Não inventes factos fora das fontes fornecidas. Responde APENAS com um array JSON.",
            },
            {
              role: "user",
              content: `Cria ${data.questionCount} perguntas sobre «${data.topic}» para um estudante moçambicano. Mistura tipos: multiple, truefalse, short, calc. Formato de cada item: {"type":"multiple|truefalse|short|calc","prompt":"...","options":["A) ...","B) ..."],"correctAnswer":"...","points":2,"explanation":"..."}. Para truefalse, options = ["Verdadeiro","Falso"] e correctAnswer = "Verdadeiro" ou "Falso". Para multiple, correctAnswer é a letra da opção correcta.\n\nFONTES VERIFICADAS:\n${
                sources.map((s, i) => `[${i + 1}] ${s.title}, p. ${s.page}: "${s.excerpt}"`).join("\n") || "(nenhuma)"
              }`,
            },
          ],
          { temperature: 0.4, maxTokens: 2000 },
        );
        const raw = result.text.trim();
        const start = raw.indexOf("[");
        const end = raw.lastIndexOf("]");
        if (start < 0 || end <= start) throw new Error("O modelo não devolveu JSON válido");
        const parsed = JSON.parse(raw.slice(start, end + 1)) as Array<Record<string, unknown>>;
        const questions = parsed
          .filter((q) => typeof q.prompt === "string" && typeof q.correctAnswer === "string")
          .slice(0, data.questionCount)
          .map((q) => ({
            type: ["multiple", "truefalse", "short", "calc", "open"].includes(String(q.type)) ? String(q.type) : "short",
            prompt: String(q.prompt).slice(0, 2000),
            options: Array.isArray(q.options) ? q.options.map((o) => String(o).slice(0, 400)).slice(0, 6) : [],
            correctAnswer: String(q.correctAnswer).slice(0, 500),
            points: Number(q.points) > 0 ? Number(q.points) : 2,
            explanation: q.explanation ? String(q.explanation).slice(0, 1000) : null,
          }));
        if (!questions.length) throw new Error("O modelo não devolveu perguntas válidas");

        const [assessment] = await db
          .insert(assessments)
          .values({
            slug: `${slugify(data.topic)}-${Date.now().toString(36)}`,
            title: `Teste de prática (IA) — ${data.topic}`,
            description: "Teste gerado pelo Educa IA para prática pessoal. Não foi revisto pela administração nem é uma prova oficial.",
            kind: "teste",
            gradeId: data.gradeId ?? null,
            subjectId: data.subjectId ?? null,
            topic: data.topic,
            durationMinutes: Math.max(5, questions.length * 3),
            isOfficial: false,
            isAiGenerated: true,
            status: "published",
            createdBy: u.id,
          })
          .returning();
        await db.insert(assessmentQuestions).values(
          questions.map((q, i) => ({ assessmentId: assessment.id, order: i + 1, ...q })),
        );
        await logUsage({ userId: u.id, operation: "chat", status: "ok", model: result.model, tokensIn: result.tokensIn, tokensOut: result.tokensOut, durationMs: Date.now() - t0 });
        return { assessment, sources };
      } catch (e) {
        await logUsage({ userId: u.id, operation: "chat", status: "error", error: (e as Error).message, durationMs: Date.now() - t0 });
        throw new ApiError(502, `Não foi possível gerar o teste: ${(e as Error).message}`, "falha_fornecedor");
      }
    },
  },
];
