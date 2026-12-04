/** Funções puras de formatação e análise de texto (testáveis sem base de dados). */

export function formatMZN(amount: number): string {
  return `${amount.toLocaleString("pt-MZ")} MT`;
}

export function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleDateString("pt-MZ", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleString("pt-MZ", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function relativeTime(value: Date | string | null | undefined, now = new Date()): string {
  if (!value) return "";
  const d = typeof value === "string" ? new Date(value) : value;
  const diff = Math.round((now.getTime() - d.getTime()) / 1000);
  if (diff < 60) return "agora mesmo";
  if (diff < 3600) return `há ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `há ${Math.floor(diff / 3600)} h`;
  if (diff < 86400 * 30) return `há ${Math.floor(diff / 86400)} dias`;
  return formatDate(d);
}

export function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/** Normaliza respostas para comparação automática. */
export function normalizeAnswer(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[.,;:!?()"ºª]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const TRUE_WORDS = new Set(["verdadeiro", "v", "true", "sim", "correcto", "correto"]);
const FALSE_WORDS = new Set(["falso", "f", "false", "nao", "incorrecto", "incorreto"]);

export function parseBooleanAnswer(value: string): boolean | null {
  const n = normalizeAnswer(value);
  if (TRUE_WORDS.has(n)) return true;
  if (FALSE_WORDS.has(n)) return false;
  return null;
}

/** Compara um número escrito por extenso ou em algarismos (tolerância para cálculos). */
export function numericMatch(answer: string, expected: string, tolerance = 1e-6): boolean | null {
  const parse = (v: string) => {
    const cleaned = v.replace(/\s/g, "").replace(",", ".");
    const m = cleaned.match(/-?\d+(\.\d+)?/);
    return m ? Number(m[0]) : NaN;
  };
  const a = parse(answer);
  const b = parse(expected);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b));
}

export type QuestionType = "multiple" | "truefalse" | "short" | "calc" | "open";

/** Correcção automática objectiva. Devolve null quando exige avaliação humana. */
export function gradeObjective(
  type: QuestionType,
  answer: string,
  correctAnswer: string,
  acceptedAnswers: string[] = [],
): { correct: boolean; needsReview: boolean } | null {
  const a = normalizeAnswer(answer);
  const candidates = [correctAnswer, ...acceptedAnswers].map(normalizeAnswer);
  if (type === "open") return null;
  if (type === "truefalse") {
    const parsed = parseBooleanAnswer(answer);
    const expected = parseBooleanAnswer(correctAnswer);
    if (parsed === null || expected === null) return { correct: false, needsReview: true };
    return { correct: parsed === expected, needsReview: false };
  }
  if (type === "calc") {
    for (const c of [correctAnswer, ...acceptedAnswers]) {
      const r = numericMatch(answer, c);
      if (r === true) return { correct: true, needsReview: false };
    }
    const anyNumeric = numericMatch(answer, correctAnswer) !== null || numericMatch(correctAnswer, answer) !== null;
    return { correct: false, needsReview: !anyNumeric };
  }
  if (type === "multiple") {
    // Aceita a letra da opção (A, B, C…), a opção por extenso («B) 2 e 3») ou o texto da opção.
    const leading = a.match(/^([a-h])(?:[\s)]|$)/)?.[1] ?? "";
    const expected = normalizeAnswer(correctAnswer);
    const expectedLetter = expected.length === 1 ? expected : "";
    const matchText = candidates.some((c) => c === a);
    const matchLetter = Boolean(leading) && leading === expectedLetter;
    return { correct: matchText || matchLetter, needsReview: false };
  }
  // short
  return { correct: candidates.some((c) => c === a), needsReview: false };
}

export interface CitationInput {
  title: string;
  author?: string | null;
  publisher?: string | null;
  edition?: string | null;
  page: number;
  isDemo?: boolean;
}

/** Citação normalizada. Nunca inventa campos em falta. */
export function formatCitation(c: CitationInput): string {
  const parts: string[] = [`«${c.title}»`];
  if (c.author) parts.push(c.author);
  if (c.publisher) parts.push(c.publisher);
  if (c.edition) parts.push(c.edition);
  parts.push(`página ${c.page}`);
  const base = `Segundo ${parts[0]}${parts.length > 2 ? `, ${parts.slice(1, -1).join(", ")}` : ""}, página ${c.page}`;
  return c.isDemo ? `${base} (documento de demonstração)` : base;
}

const STOPWORDS = new Set(
  "a o e de da do das dos em no na nos nas um uma uns umas para por com que se ao aos as os como qual quais quando onde quem mais menos muito ja nao sim ou eu tu ele ela nos vos eles elas ser estar ter haver foi era sao tem isso isto esse essa este esta aquele aquela aula materia ontem hoje continuar continua vamos sobre entre depois antes".split(
    " ",
  ),
);

export function tokenize(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
}

const CONTACT_PATTERNS = [
  /(\+?258[\s-]?)?8[0-9]([\s-]?[0-9]){7}\b/,
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i,
  /whatsapp|facebook\.com|instagram\.com|t\.me|telegram/i,
];

/** Detecta partilha de contactos pessoais (protecção de menores). */
export function containsPersonalContact(text: string): boolean {
  return CONTACT_PATTERNS.some((re) => re.test(text));
}

/** Nome público: menores não expõem o nome completo. */
export function publicName(fullName: string, isMinor: boolean): string {
  const parts = fullName.trim().split(/\s+/);
  if (!isMinor) return fullName;
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
}

export function isContinuationIntent(message: string): boolean {
  const m = message.toLowerCase();
  return /(ontem|continuar|continua|continuemos|ultima aula|última aula|materia de ontem|matéria de ontem|onde paramos|retomar)/.test(
    m,
  );
}

export function pct(part: number, total: number): number {
  if (!total) return 0;
  return Math.round((part / total) * 100);
}
