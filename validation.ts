import { z } from "zod";
import { PROVINCES, AGE_GROUPS, EDUCATION_LEVELS, LANGUAGES, PLANS, PAYMENT_PROVIDERS } from "./constants";

const provinces = PROVINCES as readonly string[];
const ageGroups = AGE_GROUPS.map((a) => a.value) as [string, ...string[]];
const levels = EDUCATION_LEVELS.map((l) => l.value) as [string, ...string[]];
const languages = LANGUAGES.map((l) => l.value) as [string, ...string[]];

export const passwordSchema = z
  .string()
  .min(8, "A palavra-passe deve ter pelo menos 8 caracteres")
  .max(128)
  .regex(/[A-Za-z]/, "Inclui pelo menos uma letra")
  .regex(/[0-9]/, "Inclui pelo menos um número");

/** Número moçambicano: +258 8X XXX XXXX (aceita espaços e traços). */
export const phoneSchema = z
  .string()
  .transform((v) => v.replace(/[\s\-()]/g, ""))
  .refine((v) => /^(\+?258)?8[0-9]{8}$/.test(v), "Indica um número moçambicano válido (ex.: 84 000 0000)")
  .transform((v) => (v.startsWith("+") ? v : `+258${v.replace(/^258/, "")}`));

export const registerEmailSchema = z
  .object({
    fullName: z.string().trim().min(3, "Indica o nome completo").max(120),
    email: z.string().trim().toLowerCase().email("E-mail inválido"),
    password: passwordSchema,
    confirmPassword: z.string(),
    acceptTerms: z.literal(true, { message: "É necessário aceitar os termos" }),
    ageGroup: z.enum(ageGroups).optional(),
    guardianEmail: z.string().trim().toLowerCase().email().optional().or(z.literal("")),
  })
  .refine((d) => d.password === d.confirmPassword, { path: ["confirmPassword"], message: "As palavras-passe não coincidem" });

export const registerPhoneSchema = z
  .object({
    fullName: z.string().trim().min(3, "Indica o nome completo").max(120),
    phone: phoneSchema,
    password: passwordSchema,
    confirmPassword: z.string(),
    acceptTerms: z.literal(true, { message: "É necessário aceitar os termos" }),
    ageGroup: z.enum(ageGroups).optional(),
    guardianEmail: z.string().trim().toLowerCase().email().optional().or(z.literal("")),
  })
  .refine((d) => d.password === d.confirmPassword, { path: ["confirmPassword"], message: "As palavras-passe não coincidem" });

export const loginSchema = z.object({
  identifier: z.string().trim().min(3, "Indica o e-mail ou número de telemóvel"),
  password: z.string().min(1, "Indica a palavra-passe"),
});

export const verifySchema = z.object({
  channel: z.enum(["email", "sms"]),
  target: z.string().trim().min(3),
  code: z.string().trim().regex(/^[0-9]{6}$/, "O código tem 6 dígitos"),
  purpose: z.enum(["verify_email", "verify_phone", "reset_password"]).default("verify_email"),
});

export const resendSchema = z.object({
  channel: z.enum(["email", "sms"]),
  target: z.string().trim().min(3),
  purpose: z.enum(["verify_email", "verify_phone", "reset_password"]),
});

export const forgotSchema = z.object({
  identifier: z.string().trim().min(3),
});

export const resetSchema = z.object({
  channel: z.enum(["email", "sms"]),
  target: z.string().trim().min(3),
  code: z.string().trim().regex(/^[0-9]{6}$/),
  password: passwordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: passwordSchema,
});

export const profileSchema = z.object({
  fullName: z.string().trim().min(3).max(120),
  ageGroup: z.enum(ageGroups).optional().nullable(),
  province: z.enum(provinces as [string, ...string[]]).optional().nullable().or(z.literal("")),
  district: z.string().trim().max(80).optional().nullable(),
  school: z.string().trim().max(120).optional().nullable(),
  educationLevel: z.enum(levels).optional().nullable().or(z.literal("")),
  gradeOrCourse: z.string().trim().max(120).optional().nullable(),
  institution: z.string().trim().max(120).optional().nullable(),
  interests: z.array(z.string().trim().max(60)).max(12).default([]),
  guardianEmail: z.string().trim().toLowerCase().email().optional().nullable().or(z.literal("")),
  guardianConsent: z.boolean().default(false),
  language: z.enum(languages).default("pt"),
  lowData: z.boolean().default(false),
  memoryEnabled: z.boolean().default(true),
  notifPrefs: z
    .object({ emailNonEssential: z.boolean(), inAppNonEssential: z.boolean() })
    .default({ emailNonEssential: true, inAppNonEssential: true }),
});

export const aiChatSchema = z.object({
  conversationId: z.number().int().positive().optional(),
  message: z.string().trim().min(1, "Escreve a tua pergunta").max(4000),
  mode: z.enum(["rapida", "professor"]).default("rapida"),
  gradeId: z.number().int().positive().optional().nullable(),
  subjectId: z.number().int().positive().optional().nullable(),
  language: z.enum(languages).default("pt"),
  attachmentIds: z.array(z.number().int().positive()).max(4).default([]),
  webSearch: z.boolean().default(false),
});

export const aiFeedbackSchema = z.object({
  messageId: z.number().int().positive(),
  rating: z.enum(["up", "down"]),
  reason: z.string().trim().max(500).optional(),
});

export const memorySchema = z.object({
  kind: z.enum(["materia", "dificuldade", "objectivo", "resultado", "ponto_estudo"]),
  topic: z.string().trim().min(2).max(160),
  summary: z.string().trim().min(2).max(1500),
  subjectId: z.number().int().positive().optional().nullable(),
});

export const materialRequestSchema = z.object({
  title: z.string().trim().min(2).max(200),
  author: z.string().trim().max(160).optional(),
  level: z.string().trim().max(40).optional(),
  gradeId: z.number().int().positive().optional().nullable(),
  subjectId: z.number().int().positive().optional().nullable(),
  notes: z.string().trim().max(1000).optional(),
});

export const postSchema = z.object({
  title: z.string().trim().min(5, "O título é muito curto").max(200),
  body: z.string().trim().min(10, "Descreve a dúvida com mais detalhe").max(4000),
  gradeId: z.number().int().positive().optional().nullable(),
  subjectId: z.number().int().positive().optional().nullable(),
  topic: z.string().trim().max(120).optional(),
  imageUrl: z.string().trim().max(300).optional().nullable(),
});

export const commentSchema = z.object({
  body: z.string().trim().min(2).max(4000),
  imageUrl: z.string().trim().max(300).optional().nullable(),
});

export const reportSchema = z.object({
  targetType: z.enum(["post", "comment", "message", "user", "tutor"]),
  targetId: z.number().int().positive(),
  reason: z.string().trim().min(3).max(120),
  details: z.string().trim().max(1500).optional(),
});

export const tutorApplicationSchema = z.object({
  fullName: z.string().trim().min(3).max(120),
  age: z.number().int().min(18, "Os explicadores devem ser maiores de 18 anos").max(90),
  location: z.string().trim().min(2).max(160),
  formation: z.string().trim().min(5).max(1000),
  experience: z.string().trim().min(5).max(1500),
  subjects: z.array(z.string().trim().max(60)).min(1, "Indica pelo menos uma disciplina").max(10),
  presentation: z.string().trim().min(20).max(2000),
  documentsNote: z.string().trim().max(1000).optional(),
  documentUrls: z.array(z.string().max(300)).max(5).default([]),
  photoUrl: z.string().max(300).optional().nullable(),
});

export const tutorReviewSchema = z.object({
  tutorId: z.number().int().positive(),
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional(),
  priorContact: z.boolean().default(false),
});

export const tutorMessageSchema = z.object({
  tutorId: z.number().int().positive(),
  studentId: z.number().int().positive().optional(),
  body: z.string().trim().min(1).max(2000),
});

export const exerciseAttemptSchema = z.object({
  answer: z.string().trim().max(4000),
});

export const assessmentSubmitSchema = z.object({
  attemptId: z.number().int().positive(),
  answers: z.array(z.object({ questionId: z.number().int().positive(), answer: z.string().max(6000) })).max(100),
  timeSpentSeconds: z.number().int().min(0).max(60 * 60 * 6).default(0),
});

export const paymentInitSchema = z.object({
  plan: z.enum(Object.keys(PLANS) as [string, ...string[]]),
  provider: z.enum(Object.keys(PAYMENT_PROVIDERS) as [string, ...string[]]),
  phone: phoneSchema,
});

export const adminUserSchema = z.object({
  status: z.enum(["active", "suspended"]).optional(),
  role: z.enum(["student", "tutor", "admin"]).optional(),
  adminLevel: z.enum(["super", "manager", "moderator", "content"]).nullable().optional(),
});

export const courseSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(10).max(3000),
  level: z.string().trim().min(2).max(40),
  gradeId: z.number().int().positive().optional().nullable(),
  subjectId: z.number().int().positive().optional().nullable(),
  category: z.string().trim().max(80).optional(),
  status: z.enum(["draft", "pending_review", "published", "archived"]).default("draft"),
});

export const moduleSchema = z.object({
  courseId: z.number().int().positive(),
  title: z.string().trim().min(2).max(200),
  order: z.number().int().min(1).default(1),
});

export const lessonSchema = z.object({
  moduleId: z.number().int().positive(),
  title: z.string().trim().min(2).max(200),
  content: z.string().trim().min(10).max(20000),
  order: z.number().int().min(1).default(1),
  aiGenerated: z.boolean().default(false),
  reviewStatus: z.enum(["approved", "pending_review"]).default("approved"),
});

export const exerciseSchema = z.object({
  gradeId: z.number().int().positive().optional().nullable(),
  subjectId: z.number().int().positive().optional().nullable(),
  topic: z.string().trim().min(2).max(160),
  title: z.string().trim().min(3).max(200),
  statement: z.string().trim().min(5).max(5000),
  type: z.enum(["multiple", "truefalse", "short", "calc", "open"]).default("multiple"),
  options: z.array(z.string().max(500)).max(8).default([]),
  correctAnswer: z.string().trim().min(1).max(2000),
  solutionSteps: z.string().trim().min(5).max(8000),
  explanation: z.string().trim().max(4000).optional(),
  difficulty: z.number().int().min(1).max(5).default(1),
});

export const assessmentSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(3000).optional(),
  kind: z.enum(["teste", "exame_oficial", "simulacao", "questionario"]).default("teste"),
  gradeId: z.number().int().positive().optional().nullable(),
  subjectId: z.number().int().positive().optional().nullable(),
  topic: z.string().trim().max(160).optional(),
  year: z.number().int().min(1990).max(2100).optional().nullable(),
  durationMinutes: z.number().int().min(1).max(300).default(30),
  isOfficial: z.boolean().default(false),
  status: z.enum(["draft", "pending_review", "published"]).default("draft"),
  questions: z
    .array(
      z.object({
        type: z.enum(["multiple", "truefalse", "short", "calc", "open"]),
        prompt: z.string().trim().min(3).max(4000),
        options: z.array(z.string().max(600)).max(8).default([]),
        correctAnswer: z.string().trim().min(1).max(3000),
        points: z.number().min(0.5).max(20).default(1),
        criteria: z.string().trim().max(2000).optional(),
        explanation: z.string().trim().max(3000).optional(),
      }),
    )
    .min(1)
    .max(60),
});

export const libraryItemSchema = z.object({
  title: z.string().trim().min(2).max(200),
  author: z.string().trim().max(160).optional(),
  publisher: z.string().trim().max(160).optional(),
  edition: z.string().trim().max(80).optional(),
  year: z.number().int().min(1900).max(2100).optional().nullable(),
  level: z.string().trim().max(40).optional(),
  gradeId: z.number().int().positive().optional().nullable(),
  subjectId: z.number().int().positive().optional().nullable(),
  category: z.string().trim().max(80).optional(),
  language: z.string().trim().max(20).default("pt"),
  license: z.string().trim().max(160).optional(),
  description: z.string().trim().max(3000).optional(),
  fileDocumentId: z.number().int().positive().optional().nullable(),
});

export const settingSchema = z.object({
  key: z.string().trim().min(2).max(80),
  value: z.record(z.string(), z.unknown()),
});

export const generateTestSchema = z.object({
  topic: z.string().trim().min(3).max(200),
  gradeId: z.number().int().positive().optional().nullable(),
  subjectId: z.number().int().positive().optional().nullable(),
  questionCount: z.number().int().min(3).max(15).default(5),
  language: z.enum(languages).default("pt"),
});

export function zodError(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join(".") ? i.path.join(".") + ": " : ""}${i.message}`).join("; ");
}
