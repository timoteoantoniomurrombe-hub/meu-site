/**
 * Camada de fornecedores de IA. A aplicação comunica apenas com a interface
 * `AIProvider`, permitindo trocar de fornecedor sem alterar o resto do sistema.
 *
 * Configuração por variáveis de ambiente (ver docs/CONFIGURACAO.md).
 */
import { aiConfigured, webSearchConfigured } from "../services";
import type { AiWebSource } from "@/db/schema";

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatTurn {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
}

export interface ChatResult {
  text: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
}

export class ProviderNotConfigured extends Error {
  constructor(message = "Fornecedor de IA não configurado") {
    super(message);
    this.name = "ProviderNotConfigured";
  }
}

export interface AIProvider {
  name: string;
  model: string;
  configured: boolean;
  chat(turns: ChatTurn[], opts?: { temperature?: number; maxTokens?: number }): Promise<ChatResult>;
  embed(texts: string[]): Promise<number[][]>;
  vision(prompt: string, imageDataUrl: string): Promise<ChatResult>;
  generateImage(prompt: string): Promise<{ dataUrl: string }>;
}

function baseUrl(): string {
  return (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
}

async function callJson(path: string, payload: unknown): Promise<any> {
  const res = await fetch(`${baseUrl()}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Fornecedor de IA respondeu ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json();
}

/** Fornecedor compatível com a API de chat da OpenAI (OpenAI, Azure, gateways, modelos locais). */
class OpenAICompatibleProvider implements AIProvider {
  name = process.env.AI_PROVIDER || "openai";
  model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  configured = true;

  async chat(turns: ChatTurn[], opts: { temperature?: number; maxTokens?: number } = {}): Promise<ChatResult> {
    const data = await callJson("/chat/completions", {
      model: this.model,
      messages: turns,
      temperature: opts.temperature ?? 0.3,
      max_tokens: opts.maxTokens ?? 1400,
    });
    return {
      text: data.choices?.[0]?.message?.content ?? "",
      model: data.model ?? this.model,
      tokensIn: data.usage?.prompt_tokens ?? 0,
      tokensOut: data.usage?.completion_tokens ?? 0,
    };
  }

  async embed(texts: string[]): Promise<number[][]> {
    const data = await callJson("/embeddings", {
      model: process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small",
      input: texts,
    });
    return (data.data ?? []).map((d: { embedding: number[] }) => d.embedding);
  }

  async vision(prompt: string, imageDataUrl: string): Promise<ChatResult> {
    const model = process.env.OPENAI_VISION_MODEL || this.model;
    const data = await callJson("/chat/completions", {
      model,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: imageDataUrl } },
          ],
        },
      ],
      temperature: 0.2,
      max_tokens: 1200,
    });
    return {
      text: data.choices?.[0]?.message?.content ?? "",
      model: data.model ?? model,
      tokensIn: data.usage?.prompt_tokens ?? 0,
      tokensOut: data.usage?.completion_tokens ?? 0,
    };
  }

  async generateImage(prompt: string): Promise<{ dataUrl: string }> {
    const model = process.env.OPENAI_IMAGE_MODEL || "dall-e-3";
    const data = await callJson("/images/generations", { model, prompt, n: 1, size: "1024x1024" });
    const item = data.data?.[0];
    if (item?.b64_json) return { dataUrl: `data:image/png;base64,${item.b64_json}` };
    if (item?.url) {
      const res = await fetch(item.url);
      const buf = Buffer.from(await res.arrayBuffer());
      return { dataUrl: `data:image/png;base64,${buf.toString("base64")}` };
    }
    throw new Error("O serviço de imagens não devolveu qualquer imagem");
  }
}

/** Fornecedor inactivo: falha de forma explícita em vez de simular respostas. */
class NullProvider implements AIProvider {
  name = "none";
  model = "—";
  configured = false;
  private fail(): never {
    throw new ProviderNotConfigured(
      "Nenhum fornecedor de IA configurado. Define OPENAI_API_KEY (e AI_PROVIDER) no servidor.",
    );
  }
  async chat(): Promise<ChatResult> {
    return this.fail();
  }
  async embed(): Promise<number[][]> {
    return this.fail();
  }
  async vision(): Promise<ChatResult> {
    return this.fail();
  }
  async generateImage(): Promise<{ dataUrl: string }> {
    return this.fail();
  }
}

let cached: AIProvider | null = null;

export function getAIProvider(): AIProvider {
  if (!cached) cached = aiConfigured() ? new OpenAICompatibleProvider() : new NullProvider();
  return cached;
}

/** Estimativa de custo (USD) — os preços reais dependem do modelo configurado. */
export function estimateCost(tokensIn: number, tokensOut: number): number {
  const inPrice = Number(process.env.AI_COST_INPUT_PER_1M || 0.15);
  const outPrice = Number(process.env.AI_COST_OUTPUT_PER_1M || 0.6);
  return Number(((tokensIn / 1_000_000) * inPrice + (tokensOut / 1_000_000) * outPrice).toFixed(6));
}

// ─────────────────────────── Pesquisa na Internet ──────────────────────────

const TRUSTED_DOMAINS = [
  "gov.mz",
  "mec.gov.mz",
  "mined.gov.mz",
  "up.ac.mz",
  "uem.mz",
  "isctem.ac.mz",
  "unesco.org",
  "who.int",
  "scielo.br",
  "sciencedirect.com",
  "springer.com",
  "arxiv.org",
  "doaj.org",
  "britannica.com",
  "khanacademy.org",
  "wikipedia.org",
];

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export async function webSearch(query: string, maxResults = 5): Promise<AiWebSource[]> {
  if (!webSearchConfigured()) throw new ProviderNotConfigured("Pesquisa na Internet não configurada (TAVILY_API_KEY).");
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: process.env.TAVILY_API_KEY,
      query,
      max_results: maxResults,
      search_depth: "basic",
      include_domains: TRUSTED_DOMAINS,
    }),
  });
  if (!res.ok) throw new Error(`Pesquisa web falhou (${res.status})`);
  const data = await res.json();
  return (data.results ?? [])
    .map((r: { title?: string; url?: string; content?: string }) => ({
      title: r.title ?? "Fonte externa",
      url: r.url ?? "",
      snippet: (r.content ?? "").slice(0, 500),
      domain: domainOf(r.url ?? ""),
    }))
    .filter((r: AiWebSource) => r.url.startsWith("http"));
}
