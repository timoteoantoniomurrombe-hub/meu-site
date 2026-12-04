import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { certificateCode, generateCode, hashPassword, hmacSha256, paymentReference, sha256, verifyHmac, verifyPassword } from "../src/lib/crypto";

test("hash de palavra-passe: verifica a palavra correcta e rejeita a incorrecta", async () => {
  const hash = await hashPassword("Teste@2026!");
  assert.ok(hash.startsWith("scrypt$"));
  assert.ok(!hash.includes("Teste@2026!"));
  assert.equal(await verifyPassword("Teste@2026!", hash), true);
  assert.equal(await verifyPassword("Errada@2026!", hash), false);
});

test("hash de palavra-passe: sais diferentes produzem hashes diferentes", async () => {
  const a = await hashPassword("Teste@2026!");
  const b = await hashPassword("Teste@2026!");
  assert.notEqual(a, b);
});

test("verifyPassword: formato inválido devolve false", async () => {
  assert.equal(await verifyPassword("x", "invalido"), false);
});

test("assinatura HMAC: válida apenas com o segredo correcto", () => {
  const body = JSON.stringify({ reference: "EMX1", status: "success", amount: 10 });
  const sig = hmacSha256("segredo", body);
  assert.equal(verifyHmac("segredo", body, sig), true);
  assert.equal(verifyHmac("segredo", body, `sha256=${sig}`), true);
  assert.equal(verifyHmac("outro", body, sig), false);
  assert.equal(verifyHmac("segredo", body, null), false);
  assert.equal(verifyHmac("segredo", `${body} `, sig), false);
});

test("código de certificado: formato EM-AAAA-XXXXXXXX sem caracteres ambíguos", () => {
  const code = certificateCode(2026);
  assert.match(code, /^EM-2026-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
  assert.notEqual(code, certificateCode(2026));
});

test("referência de pagamento única", () => {
  const refs = new Set(Array.from({ length: 200 }, () => paymentReference("MPE")));
  assert.equal(refs.size, 200);
});

test("código de verificação com 6 dígitos", () => {
  for (let i = 0; i < 50; i++) assert.match(generateCode(6), /^[0-9]{6}$/);
});

test("sha256 é determinístico", () => {
  assert.equal(sha256("educa"), sha256("educa"));
  assert.notEqual(sha256("educa"), sha256("moz"));
});
