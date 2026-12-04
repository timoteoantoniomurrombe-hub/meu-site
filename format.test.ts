import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  containsPersonalContact,
  formatCitation,
  gradeObjective,
  isContinuationIntent,
  normalizeAnswer,
  numericMatch,
  parseBooleanAnswer,
  pct,
  publicName,
  slugify,
  tokenize,
} from "../src/lib/format";

test("normalizeAnswer ignora acentos, maiúsculas e pontuação", () => {
  assert.equal(normalizeAnswer("Equação do 2.º Grau!"), "equacao do 2 grau");
});

test("escolha múltipla: aceita letra ou texto da opção", () => {
  assert.equal(gradeObjective("multiple", "B", "B")?.correct, true);
  assert.equal(gradeObjective("multiple", "b", "B")?.correct, true);
  assert.equal(gradeObjective("multiple", "A) 1 e 6", "A")?.correct, true);
  assert.equal(gradeObjective("multiple", "C", "B")?.correct, false);
});

test("verdadeiro ou falso", () => {
  assert.equal(gradeObjective("truefalse", "Verdadeiro", "Verdadeiro")?.correct, true);
  assert.equal(gradeObjective("truefalse", "Falso", "Verdadeiro")?.correct, false);
  assert.equal(gradeObjective("truefalse", "talvez", "Verdadeiro")?.needsReview, true);
  assert.equal(parseBooleanAnswer("V"), true);
  assert.equal(parseBooleanAnswer("não"), false);
});

test("cálculo: compara números com tolerância e vírgula decimal", () => {
  assert.equal(gradeObjective("calc", "9", "9")?.correct, true);
  assert.equal(gradeObjective("calc", "9,0", "9")?.correct, true);
  assert.equal(gradeObjective("calc", "8", "9")?.correct, false);
  assert.equal(numericMatch("x = 3", "3"), true);
});

test("resposta curta e desenvolvimento", () => {
  assert.equal(gradeObjective("short", "Texto Argumentativo", "texto argumentativo")?.correct, true);
  assert.equal(gradeObjective("short", "narrativo", "texto argumentativo")?.correct, false);
  assert.equal(gradeObjective("open", "qualquer", "critérios"), null);
});

test("citação: nunca inventa campos em falta", () => {
  assert.equal(
    formatCitation({ title: "Manual de Português", author: "Autor", publisher: "Editora", edition: "3.ª", page: 21 }),
    "Segundo «Manual de Português», Autor, Editora, 3.ª, página 21",
  );
  assert.equal(formatCitation({ title: "Ficha", page: 3 }), "Segundo «Ficha», página 3");
  assert.match(formatCitation({ title: "Ficha", page: 3, isDemo: true }), /demonstração/);
});

test("detecção de contactos pessoais (protecção de menores)", () => {
  assert.equal(containsPersonalContact("O meu número é 84 000 0000"), true);
  assert.equal(containsPersonalContact("liga para 840000000"), true);
  assert.equal(containsPersonalContact("escreve para nome@exemplo.com"), true);
  assert.equal(containsPersonalContact("fala comigo no whatsapp"), true);
  assert.equal(containsPersonalContact("A equação tem 9 soluções? Não, 2."), false);
  assert.equal(containsPersonalContact("O ano 2024 teve 8 000 000 de habitantes"), false);
});

test("nome público de menores é abreviado", () => {
  assert.equal(publicName("Ana Maria Machel", true), "Ana M.");
  assert.equal(publicName("Ana Maria Machel", false), "Ana Maria Machel");
});

test("intenção de continuar a matéria", () => {
  assert.equal(isContinuationIntent("Vamos continuar a matéria de ontem"), true);
  assert.equal(isContinuationIntent("O que é a fotossíntese?"), false);
});

test("tokenização remove palavras vazias", () => {
  const tokens = tokenize("Como se resolve uma equação do segundo grau?");
  assert.ok(tokens.includes("equacao"));
  assert.ok(!tokens.includes("como"));
});

test("slug e percentagem", () => {
  assert.equal(slugify("Equações do 2.º Grau!"), "equacoes-do-2-grau");
  assert.equal(pct(3, 4), 75);
  assert.equal(pct(0, 0), 0);
});
