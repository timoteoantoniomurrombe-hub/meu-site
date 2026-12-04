import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkText } from "../src/server/ai/rag";
import { verifyCitedPages, buildExtractiveAnswer, buildSystemPrompt } from "../src/server/ai/prompts";
import { rateLimit } from "../src/server/http";
import {
  loginSchema,
  paymentInitSchema,
  phoneSchema,
  registerEmailSchema,
  registerPhoneSchema,
  tutorApplicationSchema,
} from "../src/lib/validation";
import { PLANS, PAYMENT_PROVIDERS } from "../src/lib/constants";

test("chunkText: texto curto fica numa secção", () => {
  assert.deepEqual(chunkText("Uma frase curta."), ["Uma frase curta."]);
  assert.deepEqual(chunkText("   "), []);
});

test("chunkText: divide textos longos sem perder conteúdo", () => {
  const text = Array.from({ length: 200 }, (_, i) => `Frase número ${i} com alguma informação relevante.`).join(" ");
  const chunks = chunkText(text, 400, 50);
  assert.ok(chunks.length > 3);
  for (const c of chunks) assert.ok(c.length <= 450, `secção demasiado longa: ${c.length}`);
  assert.match(chunks[0], /Frase número 0/);
});

test("verifyCitedPages: marca páginas que não constam das fontes", () => {
  const sources = [{ documentId: 1, title: "Ficha", author: null, publisher: null, edition: null, page: 21, excerpt: "x", isDemo: false, score: 1 }];
  const ok = verifyCitedPages("Segundo a ficha, página 21, …", sources);
  assert.equal(ok.warnings.length, 0);
  const bad = verifyCitedPages("Segundo o manual, página 99, …", sources);
  assert.equal(bad.warnings.length, 1);
  assert.match(bad.text, /página não confirmada/);
});

test("resposta sem modelo generativo: só excertos verificados e aviso explícito", () => {
  const answer = buildExtractiveAnswer({
    question: "O que é o discriminante?",
    mode: "rapida",
    sources: [{ documentId: 1, title: "Ficha", author: "Autor", publisher: null, edition: null, page: 2, excerpt: "Δ = b² − 4ac", isDemo: false, score: 1 }],
    webSources: [],
  });
  assert.match(answer, /Informação encontrada nos manuais/);
  assert.match(answer, /página 2/);
  assert.match(answer, /Indisponível/);
  assert.doesNotMatch(answer, /página 99/);
});

test("resposta sem fontes: informa que não encontrou", () => {
  const answer = buildExtractiveAnswer({ question: "x", mode: "professor", sources: [], webSources: [] });
  assert.match(answer, /Não encontrei esta informação nos documentos aprovados/);
  assert.match(answer, /Verificação da compreensão/);
});

test("prompt do sistema inclui regras de citação e fontes", () => {
  const prompt = buildSystemPrompt({
    mode: "professor",
    language: "pt",
    gradeName: "10.ª classe",
    subjectName: "Matemática",
    sources: [{ documentId: 1, title: "Ficha", author: null, publisher: null, edition: null, page: 1, excerpt: "abc", isDemo: true, score: 1 }],
    webSources: [],
  });
  assert.match(prompt, /Nunca inventes páginas/);
  assert.match(prompt, /MODO PROFESSOR/);
  assert.match(prompt, /demonstração/);
});

test("limitação de pedidos bloqueia após o limite", () => {
  const key = `teste-${Date.now()}`;
  assert.equal(rateLimit(key, 2, 60_000), true);
  assert.equal(rateLimit(key, 2, 60_000), true);
  assert.equal(rateLimit(key, 2, 60_000), false);
});

test("validação: número moçambicano", () => {
  assert.equal(phoneSchema.parse("84 000 0000"), "+258840000000");
  assert.equal(phoneSchema.parse("+258 82 123 4567"), "+258821234567");
  assert.throws(() => phoneSchema.parse("12345"));
});

test("validação: registo por e-mail", () => {
  const ok = registerEmailSchema.parse({ fullName: "Ana Maria", email: "ANA@Exemplo.com", password: "Teste2026", confirmPassword: "Teste2026", acceptTerms: true });
  assert.equal(ok.email, "ana@exemplo.com");
  assert.throws(() => registerEmailSchema.parse({ fullName: "Ana", email: "ana@exemplo.com", password: "123", confirmPassword: "123", acceptTerms: true }));
  assert.throws(() => registerEmailSchema.parse({ fullName: "Ana Maria", email: "ana@exemplo.com", password: "Teste2026", confirmPassword: "Outra2026", acceptTerms: true }));
});

test("validação: registo por telemóvel", () => {
  const ok = registerPhoneSchema.parse({ fullName: "Ana Maria", phone: "840000000", password: "Teste2026", confirmPassword: "Teste2026", acceptTerms: true });
  assert.equal(ok.phone, "+258840000000");
});

test("validação: login e pagamento", () => {
  assert.throws(() => loginSchema.parse({ identifier: "a", password: "" }));
  const p = paymentInitSchema.parse({ plan: "diario", provider: "mpesa", phone: "840000000" });
  assert.equal(p.plan, "diario");
  assert.throws(() => paymentInitSchema.parse({ plan: "anual", provider: "mpesa", phone: "840000000" }));
  assert.throws(() => paymentInitSchema.parse({ plan: "diario", provider: "paypal", phone: "840000000" }));
});

test("validação: explicadores devem ser maiores de 18 anos", () => {
  const base = { fullName: "Nome", location: "Maputo", formation: "Licenciatura", experience: "5 anos", subjects: ["Matemática"], presentation: "Apresentação com mais de vinte caracteres." };
  assert.throws(() => tutorApplicationSchema.parse({ ...base, age: 17 }));
  assert.ok(tutorApplicationSchema.parse({ ...base, age: 25 }));
});

test("planos e provedores conforme especificação", () => {
  assert.equal(PLANS.diario.priceMtn, 10);
  assert.equal(PLANS.diario.durationHours, 24);
  assert.equal(PLANS.semanal.priceMtn, 50);
  assert.equal(PLANS.semanal.durationHours, 24 * 7);
  assert.equal(PLANS.mensal.priceMtn, 150);
  assert.equal(PLANS.mensal.durationHours, 24 * 30);
  assert.deepEqual(Object.keys(PAYMENT_PROVIDERS).sort(), ["emola", "mkesh", "mpesa"]);
});
