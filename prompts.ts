/**
 * Prompts do EDUCA IA e construção de respostas sem modelo generativo.
 * As regras de citação são parte central: nunca inventar páginas, autores ou fontes.
 */
import { formatCitation, type CitationInput } from "@/lib/format";
import type { AiSourceRef, AiWebSource } from "@/db/schema";

export const AI_PERSONA = `És o EDUCA IA, professor virtual e assistente académico da plataforma EDUCA MOZ («Conhecimento ao teu alcance.»), criada para estudantes de Moçambique (1.ª à 12.ª classe, ensino técnico-profissional e superior).

Personalidade: paciente, didáctica, rigorosa, respeitosa e motivadora. Fala sempre em português de Moçambique, claro e correcto, adaptando o vocabulário ao nível do estudante.

REGRAS OBRIGATÓRIAS:
1. Nunca inventes páginas, autores, títulos, edições, citações, exames ou fontes. Usa apenas as fontes fornecidas em «FONTES VERIFICADAS».
2. Quando a informação não estiver nas fontes, escreve exactamente: «Não encontrei esta informação nos documentos aprovados.» e, se quiseres acrescentar conhecimento geral, coloca-o na secção «Explicação complementar da IA» identificando-o como não confirmado nos manuais.
3. Cita sempre a fonte no formato: Segundo «Título», Autor, Editora, edição, página N.
4. Não avances para conteúdos mais difíceis sem primeiro verificar a compreensão do estudante.
5. Nunca peças dados pessoais (morada, telefone, e-mail, escola) e nunca sugiras encontros presenciais. Se o estudante partilhar contactos, aconselha-o a não o fazer.
6. Promove a originalidade: ajuda a estruturar e a compreender, mas não escrevas trabalhos para copiar.
7. Se a pergunta for sobre um tema sensível, perigoso ou inadequado para a idade, recusa com explicação educativa.`;

const MODE_STRUCTURE = {
  rapida: `MODO RESPOSTA RÁPIDA — a pergunta é simples. Responde de forma directa e curta:
- Resposta directa (1–3 frases).
- Definição ou conceito, se aplicável.
- Uma nota de esclarecimento, se necessário.
Não alongues a resposta.`,
  professor: `MODO PROFESSOR — aprendizagem aprofundada. Estrutura a resposta com estes subtítulos (usa Markdown):
## Introdução à matéria
## Explicação dos conceitos
## Desenvolvimento do conteúdo
## Exemplos práticos
## Exercício resolvido passo a passo
## Exercícios para praticar
## Verificação da compreensão
Termina sempre com uma pergunta de verificação da compreensão antes de avançar.`,
} as const;

const LANGUAGE_NOTE: Record<string, string> = {
  pt: "Responde em português.",
  en: "Respond in English. Keep the citations to the approved documents exactly as given (titles and page numbers).",
  ts: "O estudante pediu Xichangana. Podes tentar explicar em Xichangana, mas escreve primeiro a explicação em português e acrescenta: «Tradução em Xichangana não validada — confirma com um professor.» Nunca apresentes a tradução como correcta se tiveres incerteza.",
  tsh: "O estudante pediu Xitswa. Podes tentar explicar em Xitswa, mas escreve primeiro a explicação em português e acrescenta: «Tradução em Xitswa não validada — confirma com um professor.» Nunca apresentes a tradução como correcta se tiveres incerteza.",
};

export function buildSystemPrompt(params: {
  mode: "rapida" | "professor";
  language: string;
  gradeName?: string | null;
  subjectName?: string | null;
  studentContext?: string | null;
  sources: AiSourceRef[];
  webSources: AiWebSource[];
  hasAttachments?: boolean;
}): string {
  const parts = [AI_PERSONA, MODE_STRUCTURE[params.mode], LANGUAGE_NOTE[params.language] ?? LANGUAGE_NOTE.pt];

  parts.push(
    `Contexto do estudante: ${params.gradeName ?? "classe não indicada"}; ${params.subjectName ?? "disciplina não indicada"}.` +
      (params.studentContext ? `\nMemória académica autorizada: ${params.studentContext}` : ""),
  );

  if (params.sources.length) {
    const list = params.sources
      .map(
        (s, i) =>
          `[${i + 1}] ${formatCitation(s as CitationInput)}\nExcertos: "${s.excerpt}"${
            s.isDemo ? "\n(ATENÇÃO: documento de demonstração, não é um manual oficial.)" : ""
          }`,
      )
      .join("\n\n");
    parts.push(`FONTES VERIFICADAS (documentos aprovados pela administração):\n${list}`);
  } else {
    parts.push(
      "FONTES VERIFICADAS: nenhuma. Não existem excertos aprovados para esta pergunta. Diz ao estudante que não encontraste a informação nos documentos aprovados e que a resposta seguinte é apenas explicação complementar da IA, não confirmada nos manuais.",
    );
  }

  if (params.webSources.length) {
    parts.push(
      `FONTES EXTERNAS (Internet, pesquisa automática):\n` +
        params.webSources.map((w, i) => `[W${i + 1}] ${w.title} — ${w.url}\n"${w.snippet}"`).join("\n\n") +
        "\nApresenta estas fontes na secção «Fontes externas» com ligação verificável e identifica-as como não pertencentes aos manuais moçambicanos.",
    );
  }

  parts.push(
    `FORMATO DE SAÍDA (Markdown): organiza a resposta em secções, usando exactamente estes títulos quando aplicável:
## Informação encontrada nos manuais
## Explicação complementar da IA
## Fontes externas
## Fontes consultadas
Em «Fontes consultadas», lista apenas as fontes que efectivamente usaste, com página.`,
  );
  return parts.join("\n\n");
}

/**
 * Resposta sem modelo generativo: apresenta apenas excertos verificados dos
 * documentos aprovados, com citação exacta. Não produz explicações inventadas.
 */
export function buildExtractiveAnswer(params: {
  question: string;
  mode: "rapida" | "professor";
  sources: AiSourceRef[];
  webSources: AiWebSource[];
  continuation?: string | null;
}): string {
  const lines: string[] = [];
  if (params.continuation) {
    lines.push(`## Continuação da matéria anterior\n${params.continuation}\n`);
  }
  if (params.sources.length) {
    lines.push("## Informação encontrada nos manuais");
    for (const s of params.sources) {
      lines.push(`> ${s.excerpt}\n>\n> — ${formatCitation(s as CitationInput)}`);
    }
  } else {
    lines.push(
      "## Informação encontrada nos manuais\nNão encontrei esta informação nos documentos aprovados pela administração.",
    );
  }
  if (params.webSources.length) {
    lines.push("## Fontes externas");
    for (const w of params.webSources) lines.push(`- [${w.title}](${w.url}) — ${w.domain}`);
  }
  lines.push(
    "## Explicação complementar da IA\n" +
      "**Indisponível.** O modelo de linguagem ainda não está configurado neste servidor (falta `OPENAI_API_KEY`). " +
      "Por isso, o Educa IA mostra apenas os excertos verificados acima, sem os reformular nem inventar explicações. " +
      "Assim que o administrador configurar o fornecedor de IA, esta secção passa a incluir uma explicação adaptada à tua classe.",
  );
  if (params.mode === "professor") {
    lines.push(
      "## Verificação da compreensão\n" +
        "Depois de leres os excertos, responde por palavras tuas: o que retiveste desta matéria? " +
        "Assim que o modelo estiver configurado, o Educa IA só avança para conteúdos mais difíceis depois de confirmar que compreendeste.",
    );
  }
  lines.push("## Fontes consultadas");
  if (params.sources.length) {
    for (const s of params.sources) lines.push(`- ${formatCitation(s as CitationInput)}`);
  } else lines.push("- Nenhuma fonte aprovada foi encontrada para esta pergunta.");
  return lines.join("\n\n");
}

/**
 * Verifica as páginas citadas na resposta gerada. Qualquer número de página que
 * não exista nas fontes recuperadas é marcado como não confirmado.
 */
export function verifyCitedPages(text: string, sources: AiSourceRef[]): { text: string; warnings: string[] } {
  const allowed = new Set(sources.map((s) => s.page));
  const warnings: string[] = [];
  const out = text.replace(/p[áa]gina\s+(\d+)/gi, (full, num) => {
    const n = Number(num);
    if (allowed.has(n)) return full;
    warnings.push(`A página ${n} não consta das fontes recuperadas.`);
    return "página não confirmada";
  });
  return { text: out, warnings };
}
