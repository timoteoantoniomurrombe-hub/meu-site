/** Constantes institucionais e de domínio do EDUCA MOZ. */

export const BRAND = {
  name: "EDUCA MOZ",
  motto: "Conhecimento ao teu alcance.",
  aiName: "EDUCA IA",
  colors: { primary: "#123B70", secondary: "#2878D0", white: "#FFFFFF", light: "#F1F5F9" },
} as const;

export const PROVINCES = [
  "Maputo (cidade)",
  "Maputo (província)",
  "Gaza",
  "Inhambane",
  "Sofala",
  "Manica",
  "Tete",
  "Zambézia",
  "Nampula",
  "Cabo Delgado",
  "Niassa",
] as const;

export const EDUCATION_LEVELS = [
  { value: "primario", label: "Ensino Primário (1.ª–6.ª classe)" },
  { value: "secundario", label: "Ensino Secundário (7.ª–12.ª classe)" },
  { value: "tecnico", label: "Ensino Técnico-Profissional" },
  { value: "superior", label: "Ensino Superior" },
] as const;

export const AGE_GROUPS = [
  { value: "under13", label: "Menos de 13 anos", minor: true },
  { value: "13-15", label: "13 a 15 anos", minor: true },
  { value: "16-17", label: "16 a 17 anos", minor: true },
  { value: "18+", label: "18 anos ou mais", minor: false },
] as const;

export const LANGUAGES = [
  { value: "pt", label: "Português", validated: true },
  { value: "en", label: "English", validated: true },
  { value: "ts", label: "Xichangana", validated: false },
  { value: "tsh", label: "Xitswa", validated: false },
] as const;

/** Planos de subscrição. Mesmas funcionalidades; apenas muda a duração. */
export const PLANS = {
  diario: { key: "diario", name: "Plano Diário", priceMtn: 10, durationHours: 24, label: "24 horas" },
  semanal: { key: "semanal", name: "Plano Semanal", priceMtn: 50, durationHours: 24 * 7, label: "7 dias" },
  mensal: { key: "mensal", name: "Plano Mensal", priceMtn: 150, durationHours: 24 * 30, label: "30 dias" },
} as const;

export type PlanKey = keyof typeof PLANS;

/** Funcionalidades exclusivas de assinantes (as restantes são gratuitas). */
export const EXCLUSIVE_FEATURES = [
  "Educa IA em Modo Professor",
  "Simulações de exames com temporizador",
  "Resoluções passo a passo na Sala de Exercícios",
  "Geração de testes personalizados pela IA",
  "Descarga de materiais autorizados",
] as const;

export const PAYMENT_PROVIDERS = {
  mpesa: {
    key: "mpesa",
    name: "M-Pesa",
    envVars: ["MPESA_API_BASE_URL", "MPESA_API_KEY", "MPESA_WEBHOOK_SECRET"],
  },
  emola: {
    key: "emola",
    name: "e-Mola",
    envVars: ["EMOLA_API_BASE_URL", "EMOLA_API_KEY", "EMOLA_WEBHOOK_SECRET"],
  },
  mkesh: {
    key: "mkesh",
    name: "mKesh",
    envVars: ["MKESH_API_BASE_URL", "MKESH_API_KEY", "MKESH_WEBHOOK_SECRET"],
  },
} as const;

export type PaymentProviderKey = keyof typeof PAYMENT_PROVIDERS;

/** Variáveis de ambiente de integrações externas — usadas nos painéis de estado. */
export const INTEGRATIONS = {
  ai: {
    label: "Modelo de linguagem (Educa IA)",
    envVars: ["AI_PROVIDER", "OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_MODEL"],
    docs: "Sem chave, o Educa IA responde apenas com excertos verificados dos documentos aprovados (sem geração).",
  },
  embeddings: {
    label: "Embeddings semânticos",
    envVars: ["OPENAI_API_KEY", "OPENAI_EMBEDDING_MODEL"],
    docs: "Opcional. Sem embeddings, a pesquisa usa vectores lexicais TF-IDF calculados localmente.",
  },
  vision: {
    label: "Análise de imagens",
    envVars: ["OPENAI_API_KEY", "OPENAI_VISION_MODEL"],
    docs: "Necessário para interpretar fotografias de exercícios. O OCR local (Tesseract) funciona sem chave.",
  },
  webSearch: {
    label: "Pesquisa na Internet",
    envVars: ["WEB_SEARCH_PROVIDER", "TAVILY_API_KEY"],
    docs: "Opcional. Sem provedor, o Educa IA não apresenta fontes externas.",
  },
  email: {
    label: "E-mail (SMTP)",
    envVars: ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM"],
    docs: "Sem SMTP, os códigos são registados na caixa de saída de desenvolvimento.",
  },
  sms: {
    label: "SMS",
    envVars: ["SMS_PROVIDER", "SMS_API_BASE_URL", "SMS_API_KEY", "SMS_SENDER"],
    docs: "Necessário para verificação por telemóvel.",
  },
  payments: {
    label: "Pagamentos (M-Pesa / e-Mola / mKesh)",
    envVars: ["MPESA_API_BASE_URL", "MPESA_API_KEY", "MPESA_WEBHOOK_SECRET"],
    docs: "Sem credenciais, nenhum pagamento é confirmado e nenhuma subscrição é activada.",
  },
} as const;

/** Contas de demonstração (criadas pelo seed; identificadas como tal). */
export const DEMO_ACCOUNTS = {
  admin: { email: "admin.demo@educamoz.org", password: "Demo@2026!", label: "Administrador de demonstração" },
  student: { email: "estudante.demo@educamoz.org", password: "Demo@2026!", label: "Estudante de demonstração" },
  tutor: { email: "explicador.demo@educamoz.org", password: "Demo@2026!", label: "Explicador de demonstração" },
} as const;

export const ROLES = ["student", "tutor", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const ADMIN_LEVELS = [
  { value: "super", label: "Super administrador" },
  { value: "manager", label: "Gestor" },
  { value: "moderator", label: "Moderador" },
  { value: "content", label: "Gestor de conteúdos" },
] as const;
