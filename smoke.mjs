/**
 * Teste de fumo (smoke test) da API do EDUCA MOZ.
 *
 * Uso:  node scripts/smoke.mjs [baseUrl]
 * Requer o servidor em execução. Não altera dados de produção de forma irreversível:
 * cria registos de teste identificados como tal.
 */
import { createHmac } from "node:crypto";

const BASE = process.argv[2] || process.env.SMOKE_BASE_URL || "http://127.0.0.1:3000";
const results = [];
let cookie = "";

function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "✔" : "✘"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function api(path, { method = "GET", body, headers = {}, raw } = {}) {
  const init = { method, headers: { "x-em-client": "web", ...(cookie ? { cookie } : {}), ...headers } };
  if (body !== undefined) {
    if (body instanceof FormData) init.body = body;
    else {
      init.headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }
  }
  const res = await fetch(`${BASE}${path}`, init);
  const setCookie = res.headers.getSetCookie?.() ?? [];
  for (const c of setCookie) {
    const pair = c.split(";")[0];
    if (pair.startsWith("em_session=")) cookie = pair;
  }
  if (raw) return res;
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

async function main() {
  // 1. Saúde e catálogo público
  const health = await api("/api/health");
  check("GET /api/health", health.status === 200 && health.data?.ok === true);
  const catalog = await api("/api/catalog");
  check("GET /api/catalog", catalog.status === 200 && catalog.data?.grades?.length >= 12, `${catalog.data?.grades?.length} classes`);
  check("Planos correctos (10/50/150 MT)", catalog.data?.plans?.diario?.priceMtn === 10 && catalog.data?.plans?.semanal?.priceMtn === 50 && catalog.data?.plans?.mensal?.priceMtn === 150);

  // 2. Registo + verificação (caixa de saída de desenvolvimento)
  const email = `teste.${Date.now()}@educamoz.org`;
  const reg = await api("/api/auth/register/email", {
    method: "POST",
    body: { fullName: "Utilizador de Teste", email, password: "Teste@2026!", confirmPassword: "Teste@2026!", acceptTerms: true, ageGroup: "18+" },
  });
  check("POST /api/auth/register/email", reg.status === 200, reg.data?.error ?? "");
  const devCode = reg.data?.devCode;
  if (devCode) {
    const ver = await api("/api/auth/verify", { method: "POST", body: { channel: "email", target: email, code: devCode, purpose: "verify_email" } });
    check("POST /api/auth/verify (código de desenvolvimento)", ver.status === 200);
  } else {
    check("Verificação por código", false, "sem provedor de e-mail nem caixa de desenvolvimento — configure SMTP ou EDUCA_DEV_OUTBOX");
  }

  // 3. Sessão de demonstração (estudante)
  const demo = await api("/api/auth/demo", { method: "POST", body: { role: "student" } });
  check("POST /api/auth/demo (estudante)", demo.status === 200);
  const me = await api("/api/auth/me");
  check("GET /api/auth/me", me.status === 200 && me.data?.user?.role === "student", me.data?.user?.profile?.fullName ?? "");
  const dash = await api("/api/dashboard");
  check("GET /api/dashboard", dash.status === 200 && typeof dash.data?.summary?.coursesInProgress === "number");

  // 4. Educa IA com RAG
  const status = await api("/api/ai/status");
  check("GET /api/ai/status", status.status === 200 && status.data?.approvedDocuments >= 3, `documentos aprovados: ${status.data?.approvedDocuments}`);
  const chat = await api("/api/ai/chat", {
    method: "POST",
    body: { message: "Como se resolve uma equação do segundo grau e o que é o discriminante?", mode: "rapida", language: "pt" },
  });
  const answer = chat.data?.assistantMessage;
  check("POST /api/ai/chat (RAG com fontes)", chat.status === 200 && (answer?.sources?.length ?? 0) > 0, `fontes: ${answer?.sources?.length ?? 0}`);
  check("Resposta cita páginas verificadas", /p[áa]gina \d+/.test(answer?.content ?? ""), (answer?.content ?? "").slice(0, 80).replace(/\n/g, " "));
  check("Sem modelo generativo: aviso explícito", answer?.meta?.aiAvailable === false ? /Indispon/.test(answer.content) : true);
  const cont = await api("/api/ai/chat", { method: "POST", body: { message: "Vamos continuar a matéria de ontem", mode: "rapida", language: "pt" } });
  check("Memória académica: continuação", cont.status === 200 && Boolean(cont.data?.assistantMessage?.meta?.continuation), cont.data?.assistantMessage?.meta?.continuation ?? "sem memória");
  const memory = await api("/api/memory");
  check("GET /api/memory", memory.status === 200 && Array.isArray(memory.data?.memory));

  // 5. Biblioteca, cursos, exercícios, exames
  const lib = await api("/api/library");
  check("GET /api/library", lib.status === 200 && lib.data?.items?.length >= 3);
  const dl = await api(`/api/documents/${lib.data?.items?.[0]?.fileDocumentId}/download`, { raw: true });
  check("Descarga de documento autorizado", dl.status === 200, `HTTP ${dl.status}`);
  const courses = await api("/api/courses");
  check("GET /api/courses", courses.status === 200 && courses.data?.courses?.length >= 2);
  const courseId = courses.data?.courses?.[0]?.id;
  const course = await api(`/api/courses/${courseId}`);
  check("GET /api/courses/:id", course.status === 200 && course.data?.lessons?.length > 0);
  const enroll = await api(`/api/courses/${courseId}/enroll`, { method: "POST" });
  check("POST /api/courses/:id/enroll", enroll.status === 200);
  for (const l of course.data?.lessons ?? []) await api(`/api/lessons/${l.id}/complete`, { method: "POST" });
  const certs = await api("/api/certificates");
  check("Conclusão de curso emite certificado", certs.status === 200 && certs.data?.certificates?.length >= 1, certs.data?.certificates?.[0]?.code ?? "");
  const code = certs.data?.certificates?.[0]?.code;
  if (code) {
    const verify = await api(`/api/certificates/verify/${code}`);
    check("Verificação pública de certificado", verify.status === 200 && verify.data?.valid === true);
    const qr = await api(`/api/certificates/${code}/qr`, { raw: true });
    check("QR Code do certificado", qr.status === 200 && (qr.headers.get("content-type") ?? "").includes("svg"));
  }

  const ex = await api("/api/exercises");
  check("GET /api/exercises", ex.status === 200 && ex.data?.exercises?.length >= 6);
  const exId = ex.data?.exercises?.[0]?.id;
  const attempt = await api(`/api/exercises/${exId}/attempt`, { method: "POST", body: { answer: "B" } });
  check("POST /api/exercises/:id/attempt", attempt.status === 200 && typeof attempt.data?.isCorrect === "boolean", `correcto: ${attempt.data?.isCorrect}`);

  const asm = await api("/api/assessments");
  check("GET /api/assessments", asm.status === 200 && asm.data?.assessments?.length >= 2);
  const sim = asm.data?.assessments?.find((a) => a.kind === "simulacao");
  const start = await api(`/api/assessments/${sim.id}/start`, { method: "POST" });
  check("POST /api/assessments/:id/start", start.status === 200 && start.data?.questions?.length >= 3);
  const answers = (start.data?.questions ?? []).map((q) => {
    if (q.type === "multiple") return { questionId: q.id, answer: q.prompt.includes("coeficiente do termo linear") ? "B" : "B" };
    if (q.type === "truefalse") return { questionId: q.id, answer: "Verdadeiro" };
    if (q.type === "calc") return { questionId: q.id, answer: "0" };
    if (q.type === "short") return { questionId: q.id, answer: "duas" };
    return { questionId: q.id, answer: "Isolo x ao quadrado e extraio a raiz quadrada: x = 3 ou x = -3." };
  });
  const submit = await api(`/api/assessments/${sim.id}/submit`, { method: "POST", body: { attemptId: start.data?.attempt?.id, answers, timeSpentSeconds: 120 } });
  check("POST /api/assessments/:id/submit (correcção automática)", submit.status === 200 && typeof submit.data?.attempt?.percentage === "number", `classificação: ${submit.data?.attempt?.percentage}%`);
  check("Perguntas abertas exigem revisão humana", submit.data?.attempt?.needsHumanReview === true);

  // 6. Comunidade e explicadores
  const post = await api("/api/community/posts", {
    method: "POST",
    body: { title: "Dúvida de teste automático", body: "Como resolvo esta equação do segundo grau? Preciso de ajuda.", gradeId: catalog.data?.grades?.[9]?.id },
  });
  check("POST /api/community/posts", post.status === 200, post.data?.error ?? "");
  const blockedContact = await api("/api/community/posts", { method: "POST", body: { title: "Contacto pessoal", body: "O meu número é 84 000 0000, falem comigo." } });
  check("Bloqueio de contactos pessoais", blockedContact.status === 400);
  const comment = await api(`/api/community/posts/${post.data?.post?.id}/comments`, { method: "POST", body: { body: "Calcula primeiro o discriminante." } });
  check("POST /api/community/posts/:id/comments", comment.status === 200);
  const best = await api(`/api/community/posts/${post.data?.post?.id}/best/${comment.data?.comment?.id}`, { method: "POST" });
  check("Destacar melhor explicação", best.status === 200);
  const report = await api("/api/community/report", { method: "POST", body: { targetType: "post", targetId: post.data?.post?.id, reason: "Teste de moderação" } });
  check("POST /api/community/report", report.status === 200);
  const tutors = await api("/api/tutors");
  check("GET /api/tutors", tutors.status === 200 && tutors.data?.tutors?.length >= 1);
  const tutorId = tutors.data?.tutors?.[0]?.id;
  const msg = await api("/api/tutors/messages", { method: "POST", body: { tutorId, body: "Bom dia, tenho uma dúvida de Matemática." } });
  check("POST /api/tutors/messages (com moderação)", msg.status === 200 && msg.data?.message?.flagged === true, "conversa com menor sinalizada");
  const review = await api(`/api/tutors/${tutorId}/review`, { method: "POST", body: { tutorId, rating: 5, comment: "Muito claro.", priorContact: true } });
  check("POST /api/tutors/:id/review", review.status === 200);

  // 7. Subscrições e pagamentos
  const plans = await api("/api/billing/plans");
  check("GET /api/billing/plans", plans.status === 200 && plans.data?.plans?.length === 3);
  const pay = await api("/api/billing/payments", { method: "POST", body: { plan: "diario", provider: "mpesa", phone: "840000000" } });
  const providerConfigured = pay.data?.providerConfigured;
  const payReference = pay.data?.payment?.reference ?? pay.data?.details?.reference;
  check(
    "POST /api/billing/payments",
    (pay.status === 200 && pay.data?.payment?.status === "pending") || pay.status === 502,
    providerConfigured ? `provedor configurado mas incontactável (HTTP ${pay.status})` : "provedor não configurado — nada activado",
  );
  const subBefore = await api("/api/billing/subscription");
  check("Pagamento pendente não activa subscrição", subBefore.data?.payments?.[0]?.status !== "confirmed" || providerConfigured);

  // 8. Protecção de rotas
  const noAuth = await fetch(`${BASE}/api/dashboard`);
  check("Rota protegida sem sessão devolve 401", noAuth.status === 401);
  const noCsrf = await fetch(`${BASE}/api/community/posts`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  check("Mutação sem cabeçalho de segurança devolvolve 403", noCsrf.status === 403);

  // 9. Webhook (assinatura inválida e, se houver segredo, confirmação válida + repetição)
  const badHook = await fetch(`${BASE}/api/billing/webhook/mpesa`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-signature": "invalida" },
    body: JSON.stringify({ id: `evt-invalid-${Date.now()}`, reference: payReference, status: "success", amount: 10 }),
  });
  check("Webhook com assinatura inválida é recusado", badHook.status === 401 || badHook.status === 503, `HTTP ${badHook.status}`);
  const secret = process.env.MPESA_WEBHOOK_SECRET;
  if (secret && payReference) {
    const body = JSON.stringify({ id: `evt-${Date.now()}`, reference: payReference, status: "success", amount: 10, transactionId: "TX-TESTE" });
    const sig = createHmac("sha256", secret).update(body).digest("hex");
    const good = await fetch(`${BASE}/api/billing/webhook/mpesa`, { method: "POST", headers: { "content-type": "application/json", "x-signature": sig }, body });
    check("Webhook válido confirma pagamento e activa subscrição", good.status === 200);
    const replay = await fetch(`${BASE}/api/billing/webhook/mpesa`, { method: "POST", headers: { "content-type": "application/json", "x-signature": sig }, body });
    const replayData = await replay.json();
    check("Repetição do webhook é ignorada (idempotência)", replay.status === 200 && replayData.status === "duplicate");
  } else {
    console.log("ℹ Webhook válido não testado: defina MPESA_WEBHOOK_SECRET no servidor para o teste completo.");
  }

  // 10. Administração
  await api("/api/auth/logout", { method: "POST" });
  cookie = "";
  const adminLogin = await api("/api/auth/demo", { method: "POST", body: { role: "admin" } });
  check("POST /api/auth/demo (administrador)", adminLogin.status === 200);
  const overview = await api("/api/admin/overview");
  check("GET /api/admin/overview", overview.status === 200 && overview.data?.users > 0);
  const forbidden = await api("/api/admin/users", { method: "PATCH" });
  check("Rota de administração exige método correcto", forbidden.status === 404 || forbidden.status === 405);

  const form = new FormData();
  form.set("title", "Documento de teste automático");
  form.set("licenseBasis", "uso interno");
  form.set("language", "pt");
  form.set("content", "Teste automático. A fotossíntese ocorre nos cloroplastos e produz glicose e oxigénio.");
  const upload = await api("/api/admin/documents", { method: "POST", body: form });
  check("POST /api/admin/documents (carregar e processar)", upload.status === 200 && upload.data?.document?.status === "ready", upload.data?.ingestionError ?? `secções: ${upload.data?.ingestion?.chunkCount}`);
  const docId = upload.data?.document?.id;
  if (docId) {
    const approve = await api(`/api/admin/documents/${docId}/approve`, { method: "POST" });
    check("Aprovação administrativa publica o documento", approve.status === 200);
  }
  const docs = await api("/api/admin/documents");
  check("GET /api/admin/documents", docs.status === 200 && docs.data?.documents?.length >= 4);
  const users = await api("/api/admin/users");
  check("GET /api/admin/users", users.status === 200 && users.data?.users?.length >= 3);
  const apps = await api("/api/admin/tutor-applications?status=pending");
  check("GET /api/admin/tutor-applications", apps.status === 200);
  const reports = await api("/api/admin/reports?status=open");
  check("GET /api/admin/reports", reports.status === 200 && reports.data?.reports?.length >= 1);
  const aiOverview = await api("/api/admin/ai/overview");
  check("GET /api/admin/ai/overview", aiOverview.status === 200 && Array.isArray(aiOverview.data?.integrations));
  const audit = await api("/api/admin/audit");
  check("GET /api/admin/audit", audit.status === 200 && audit.data?.logs?.length > 0);
  const fin = await api("/api/admin/payments");
  check("GET /api/admin/payments", fin.status === 200);

  // 11. Progresso e notificações
  await api("/api/auth/logout", { method: "POST" });
  cookie = "";
  await api("/api/auth/demo", { method: "POST", body: { role: "student" } });
  const progress = await api("/api/progress");
  check("GET /api/progress", progress.status === 200 && Array.isArray(progress.data?.subjects));
  const notif = await api("/api/notifications");
  check("GET /api/notifications", notif.status === 200);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} verificações com sucesso.`);
  if (failed.length) {
    console.log("Falhas:");
    for (const f of failed) console.log(` - ${f.name}${f.detail ? `: ${f.detail}` : ""}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
