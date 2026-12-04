/**
 * Sistema RAG do Educa IA.
 *
 * - Indexação: extracção de texto de PDF (unpdf), OCR local (Tesseract, português),
 *   divisão em secções com número de página e, opcionalmente, embeddings.
 * - Pesquisa híbrida: pré-filtro pelo índice GIN (tsvector) do PostgreSQL,
 *   reclassificação BM25 e, quando existem embeddings, similaridade de cosseno.
 * - Só entram na base activa documentos com estado «approved».
 */
import { db } from "@/db";
import { documentPages, knowledgeDocuments, type AiSourceRef } from "@/db/schema";
import { eq, sql } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { tokenize } from "@/lib/format";
import { getAIProvider } from "./provider";

const MAX_CANDIDATES = 250;
const DEFAULT_TOP_K = 5;

interface Candidate {
  id: number;
  document_id: number;
  page_number: number;
  content: string;
  embedding: number[] | null;
  title: string;
  author: string | null;
  publisher: string | null;
  edition: string | null;
  is_demo: boolean;
}

export interface RetrieveOptions {
  gradeId?: number | null;
  subjectId?: number | null;
  topK?: number;
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Pontuação BM25 sobre os candidatos (k1 = 1.5, b = 0.75). */
function bm25(queryTokens: string[], docs: string[][]): number[] {
  const N = docs.length || 1;
  const avgdl = docs.reduce((s, d) => s + d.length, 0) / N || 1;
  const df = new Map<string, number>();
  for (const t of queryTokens) df.set(t, 0);
  for (const d of docs) {
    const seen = new Set(d);
    for (const t of queryTokens) if (seen.has(t)) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const k1 = 1.5;
  const b = 0.75;
  return docs.map((d) => {
    const tf = new Map<string, number>();
    for (const t of d) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0;
    for (const t of queryTokens) {
      const f = tf.get(t) ?? 0;
      if (!f) continue;
      const idf = Math.log(1 + (N - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (d.length / avgdl))));
    }
    return score;
  });
}

export async function retrieve(query: string, opts: RetrieveOptions = {}): Promise<AiSourceRef[]> {
  const qTokens = Array.from(new Set(tokenize(query))).slice(0, 14);
  if (!qTokens.length) return [];
  const tsq = qTokens
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter((t) => t.length >= 3)
    .map((t) => (t.length >= 4 ? `${t}:*` : t))
    .join(" | ");
  if (!tsq) return [];

  const filters = [sql`d.status = 'approved'`, sql`to_tsvector('simple', p.content) @@ to_tsquery('simple', ${tsq})`];
  if (opts.gradeId) filters.push(sql`d.grade_id = ${opts.gradeId}`);
  if (opts.subjectId) filters.push(sql`d.subject_id = ${opts.subjectId}`);
  const where = sql.join(filters, sql` AND `);

  const result = await db.execute(sql`
    SELECT p.id, p.document_id, p.page_number, p.content, p.embedding,
           d.title, d.author, d.publisher, d.edition, d.is_demo
    FROM document_pages p
    JOIN knowledge_documents d ON d.id = p.document_id
    WHERE ${where}
    LIMIT ${MAX_CANDIDATES}
  `);
  const rows = result.rows as unknown as Candidate[];
  if (!rows.length) return [];

  const docTokens = rows.map((r) => tokenize(r.content));
  const lexical = bm25(qTokens, docTokens);
  const maxLex = Math.max(...lexical, 0.0001);

  let queryEmbedding: number[] | null = null;
  const provider = getAIProvider();
  const hasEmbeddings = rows.some((r) => Array.isArray(r.embedding) && r.embedding.length > 0);
  if (hasEmbeddings && provider.configured) {
    try {
      const [emb] = await provider.embed([query]);
      queryEmbedding = emb ?? null;
    } catch (e) {
      console.warn("[rag] embeddings indisponíveis, a usar apenas BM25", e);
    }
  }

  const scored = rows.map((r, i) => {
    const lex = lexical[i] / maxLex;
    const emb =
      queryEmbedding && Array.isArray(r.embedding) && r.embedding.length ? cosine(queryEmbedding, r.embedding) : null;
    const score = emb === null ? lex : 0.5 * lex + 0.5 * Math.max(0, emb);
    return { r, score };
  });
  scored.sort((a, b) => b.score - a.score);

  const topK = opts.topK ?? DEFAULT_TOP_K;
  return scored
    .slice(0, topK)
    .filter((s) => s.score > 0.05)
    .map(({ r, score }) => ({
      documentId: r.document_id,
      title: r.title,
      author: r.author,
      publisher: r.publisher,
      edition: r.edition,
      page: r.page_number,
      excerpt: r.content.length > 700 ? `${r.content.slice(0, 700)}…` : r.content,
      isDemo: r.is_demo,
      score: Number(score.toFixed(4)),
    }));
}

// ─────────────────────────────── Indexação ─────────────────────────────────

/** Divide o texto de uma página em secções, respeitando frases. */
export function chunkText(text: string, maxLen = 1300, overlap = 150): string[] {
  const clean = text.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (clean.length <= maxLen) return clean ? [clean] : [];
  const sentences = clean.split(/(?<=[.!?…:;])\s+|\n+/);
  const chunks: string[] = [];
  let current = "";
  for (const s of sentences) {
    if (current.length + s.length + 1 > maxLen && current.length > 0) {
      chunks.push(current.trim());
      current = current.slice(Math.max(0, current.length - overlap));
      const lastSpace = current.lastIndexOf(" ");
      if (lastSpace > 0) current = current.slice(lastSpace + 1);
    }
    current += (current ? " " : "") + s;
    if (current.length >= maxLen) {
      chunks.push(current.trim());
      current = "";
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.filter((c) => c.length > 20);
}

export async function extractPdfPages(buffer: Buffer): Promise<string[]> {
  const { extractText } = await import("unpdf");
  const out = await extractText(new Uint8Array(buffer), { mergePages: false });
  const text = Array.isArray(out.text) ? out.text : [String(out.text ?? "")];
  return text.map((t) => t ?? "");
}

let ocrAvailable: boolean | null = null;

export async function ocrImage(buffer: Buffer): Promise<string> {
  try {
    const { createWorker } = await import("tesseract.js");
    const langPath = path.join(process.cwd(), "public", "tessdata");
    const worker = await createWorker(process.env.OCR_LANGUAGE || "por", 1, {
      langPath,
      gzip: true,
      cacheMethod: "none",
      logger: () => undefined,
    });
    try {
      const { data } = await worker.recognize(buffer);
      return data.text ?? "";
    } finally {
      await worker.terminate();
    }
  } catch (e) {
    ocrAvailable = false;
    throw new Error(`OCR indisponível: ${(e as Error).message}`);
  }
}

export function ocrIsAvailable(): boolean {
  return ocrAvailable !== false;
}

export interface IngestResult {
  pageCount: number;
  chunkCount: number;
  ocrStatus: "not_needed" | "pending" | "done" | "failed" | "unavailable";
  ocrNote: string | null;
  embeddings: boolean;
}

/**
 * Processa um documento carregado: extrai texto, aplica OCR quando necessário,
 * divide em secções e indexa. NÃO publica o documento na base activa —
 * isso exige aprovação administrativa (estado «approved»).
 */
export async function ingestDocument(documentId: number): Promise<IngestResult> {
  const [doc] = await db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.id, documentId)).limit(1);
  if (!doc) throw new Error("Documento não encontrado");
  if (!doc.storagePath) throw new Error("O documento não tem ficheiro associado");

  await db
    .update(knowledgeDocuments)
    .set({ status: "processing", errorMessage: null, updatedAt: new Date() })
    .where(eq(knowledgeDocuments.id, documentId));

  try {
    const buffer = await readFile(doc.storagePath);
    let pages: string[] = [];
    let ocrStatus: IngestResult["ocrStatus"] = "not_needed";
    let ocrNote: string | null = null;
    let usedOcr = false;

    if (doc.fileMime === "application/pdf") {
      pages = await extractPdfPages(buffer);
      const empty = pages.filter((p) => p.trim().length < 40).length;
      if (empty > 0) {
        ocrStatus = "pending";
        ocrNote = `${empty} página(s) sem camada de texto. Para aplicar OCR, carregue essas páginas como imagem (PNG/JPG) — este servidor não rasteriza PDFs.`;
      }
    } else if (doc.fileMime?.startsWith("image/")) {
      try {
        const text = await ocrImage(buffer);
        pages = [text];
        usedOcr = true;
        ocrStatus = "done";
        ocrNote = "Texto reconhecido por OCR local (Tesseract). Reveja as páginas antes de aprovar.";
      } catch (e) {
        ocrStatus = "unavailable";
        ocrNote = (e as Error).message;
        pages = [];
      }
    } else {
      pages = [buffer.toString("utf8")];
    }

    await db.delete(documentPages).where(eq(documentPages.documentId, documentId));

    const chunks: { pageNumber: number; chunkIndex: number; content: string }[] = [];
    pages.forEach((pageText, i) => {
      chunkText(pageText).forEach((content, j) => {
        chunks.push({ pageNumber: i + 1, chunkIndex: j, content });
      });
    });

    if (!chunks.length) {
      const note =
        ocrNote ??
        "Não foi possível extrair texto. Verifique o ficheiro ou carregue páginas digitalizadas como imagem.";
      await db
        .update(knowledgeDocuments)
        .set({
          status: "failed",
          errorMessage: note,
          pageCount: pages.length,
          chunkCount: 0,
          ocrStatus,
          ocrNote: note,
          updatedAt: new Date(),
        })
        .where(eq(knowledgeDocuments.id, documentId));
      throw new Error(note);
    }

    // Embeddings (opcionais)
    let embeddings: number[][] | null = null;
    const provider = getAIProvider();
    if (provider.configured && process.env.AI_EMBEDDINGS !== "false") {
      try {
        embeddings = await provider.embed(chunks.map((c) => c.content.slice(0, 6000)));
        ocrAvailable = ocrAvailable ?? true;
      } catch (e) {
        console.warn("[rag] falha ao calcular embeddings; documento indexado apenas com BM25", e);
      }
    }

    const BATCH = 100;
    for (let i = 0; i < chunks.length; i += BATCH) {
      const slice = chunks.slice(i, i + BATCH);
      await db.insert(documentPages).values(
        slice.map((c, j) => ({
          documentId,
          pageNumber: c.pageNumber,
          chunkIndex: c.chunkIndex,
          content: c.content,
          embedding: embeddings ? (embeddings[i + j] ?? null) : null,
        })),
      );
    }

    const nextStatus = doc.status === "approved" ? "approved" : "ready";
    await db
      .update(knowledgeDocuments)
      .set({
        status: nextStatus,
        pageCount: pages.length,
        chunkCount: chunks.length,
        ocrStatus: usedOcr ? "done" : ocrStatus,
        ocrNote,
        errorMessage: null,
        updatedAt: new Date(),
      })
      .where(eq(knowledgeDocuments.id, documentId));

    return {
      pageCount: pages.length,
      chunkCount: chunks.length,
      ocrStatus: usedOcr ? "done" : ocrStatus,
      ocrNote,
      embeddings: Boolean(embeddings),
    };
  } catch (e) {
    const message = (e as Error).message;
    await db
      .update(knowledgeDocuments)
      .set({ status: "failed", errorMessage: message, updatedAt: new Date() })
      .where(eq(knowledgeDocuments.id, documentId))
      .catch(() => undefined);
    throw new Error(message);
  }
}
