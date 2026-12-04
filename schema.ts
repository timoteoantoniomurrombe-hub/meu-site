/**
 * EDUCA MOZ — modelo de dados relacional (PostgreSQL + Drizzle ORM).
 *
 * Organização:
 *  1. Utilizadores, sessões, verificação, perfis
 *  2. Estrutura curricular (classes, disciplinas)
 *  3. Explicadores e candidaturas
 *  4. Cursos, módulos, lições, matrículas
 *  5. Biblioteca digital e pedidos de materiais
 *  6. Base de conhecimentos (RAG): documentos, páginas, chunks
 *  7. Educa IA: conversas, mensagens, memória, utilização, feedback
 *  8. Exercícios, avaliações, exames, tentativas
 *  9. Comunidade, denúncias, bloqueios
 * 10. Certificados
 * 11. Subscrições e pagamentos
 * 12. Notificações, auditoria, configurações, ficheiros
 */
import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  doublePrecision,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

// ───────────────────────────── 1. Utilizadores ─────────────────────────────

export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    email: text("email"),
    phone: text("phone"),
    passwordHash: text("password_hash").notNull(),
    role: text("role").notNull().default("student"), // student | tutor | admin
    adminLevel: text("admin_level"), // super | manager | moderator | content
    status: text("status").notNull().default("active"), // active | suspended | deleted
    emailVerified: boolean("email_verified").notNull().default(false),
    phoneVerified: boolean("phone_verified").notNull().default(false),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    lockedUntil: timestamp("locked_until"),
    isDemo: boolean("is_demo").notNull().default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email), uniqueIndex("users_phone_uq").on(t.phone)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    userAgent: text("user_agent"),
    ip: text("ip"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at").notNull().defaultNow(),
    expiresAt: timestamp("expires_at").notNull(),
    revokedAt: timestamp("revoked_at"),
  },
  (t) => [uniqueIndex("sessions_token_uq").on(t.tokenHash), index("sessions_user_idx").on(t.userId)],
);

export const verificationCodes = pgTable(
  "verification_codes",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(), // email | sms
    target: text("target").notNull(),
    purpose: text("purpose").notNull(), // verify_email | verify_phone | reset_password
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: timestamp("expires_at").notNull(),
    consumedAt: timestamp("consumed_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("verification_user_idx").on(t.userId, t.purpose)],
);

/** Registo de mensagens enviadas (e-mail/SMS). Nunca contém palavras-passe. */
export const outbox = pgTable("outbox", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
  channel: text("channel").notNull(),
  target: text("target").notNull(),
  subject: text("subject"),
  body: text("body").notNull(),
  purpose: text("purpose").notNull(),
  providerStatus: text("provider_status").notNull(), // sent | not_configured | failed
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const profiles = pgTable(
  "profiles",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    fullName: text("full_name").notNull(),
    photoUrl: text("photo_url"),
    ageGroup: text("age_group"), // under13 | 13-15 | 16-17 | 18+
    isMinor: boolean("is_minor").notNull().default(false),
    province: text("province"),
    district: text("district"),
    school: text("school"),
    educationLevel: text("education_level"), // primario | secundario | tecnico | superior
    gradeOrCourse: text("grade_or_course"),
    institution: text("institution"),
    interests: jsonb("interests").$type<string[]>().notNull().default([]),
    guardianEmail: text("guardian_email"),
    guardianConsent: boolean("guardian_consent").notNull().default(false),
    language: text("language").notNull().default("pt"),
    lowData: boolean("low_data").notNull().default(false),
    memoryEnabled: boolean("memory_enabled").notNull().default(true),
    notifPrefs: jsonb("notif_prefs")
      .$type<{ emailNonEssential: boolean; inAppNonEssential: boolean }>()
      .notNull()
      .default({ emailNonEssential: true, inAppNonEssential: true }),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("profiles_user_uq").on(t.userId)],
);

// ──────────────────────── 2. Estrutura curricular ───────────────────────────

export const grades = pgTable("grades", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(), // 1..12, tecnico, superior
  name: text("name").notNull(),
  level: text("level").notNull(), // primario | secundario | tecnico | superior
  order: integer("order").notNull(),
});

export const subjects = pgTable("subjects", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  level: text("level").notNull().default("all"),
  order: integer("order").notNull().default(0),
});

// ───────────────────── 3. Explicadores e candidaturas ──────────────────────

export const tutorApplications = pgTable("tutor_applications", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
  fullName: text("full_name").notNull(),
  photoUrl: text("photo_url"),
  age: integer("age").notNull(),
  location: text("location").notNull(),
  formation: text("formation").notNull(),
  experience: text("experience").notNull(),
  subjects: jsonb("subjects").$type<string[]>().notNull().default([]),
  presentation: text("presentation").notNull(),
  documentsNote: text("documents_note"),
  documentUrls: jsonb("document_urls").$type<string[]>().notNull().default([]),
  status: text("status").notNull().default("pending"), // pending | approved | rejected
  reviewNote: text("review_note"),
  reviewedBy: integer("reviewed_by").references(() => users.id, { onDelete: "set null" }),
  reviewedAt: timestamp("reviewed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const tutors = pgTable(
  "tutors",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
    applicationId: integer("application_id").references(() => tutorApplications.id, { onDelete: "set null" }),
    fullName: text("full_name").notNull(),
    photoUrl: text("photo_url"),
    age: integer("age"),
    location: text("location"),
    formation: text("formation"),
    experience: text("experience"),
    subjects: jsonb("subjects").$type<string[]>().notNull().default([]),
    presentation: text("presentation"),
    status: text("status").notNull().default("active"), // active | suspended
    ratingAvg: doublePrecision("rating_avg").notNull().default(0),
    ratingCount: integer("rating_count").notNull().default(0),
    approvedAt: timestamp("approved_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("tutors_status_idx").on(t.status)],
);

export const tutorReviews = pgTable(
  "tutor_reviews",
  {
    id: serial("id").primaryKey(),
    tutorId: integer("tutor_id")
      .notNull()
      .references(() => tutors.id, { onDelete: "cascade" }),
    studentId: integer("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    rating: integer("rating").notNull(),
    comment: text("comment"),
    priorContact: boolean("prior_contact").notNull().default(false),
    status: text("status").notNull().default("published"), // published | hidden
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("tutor_review_uq").on(t.tutorId, t.studentId)],
);

/** Mensagens privadas explicador–estudante. Todas ficam registadas para moderação. */
export const tutorMessages = pgTable(
  "tutor_messages",
  {
    id: serial("id").primaryKey(),
    tutorId: integer("tutor_id")
      .notNull()
      .references(() => tutors.id, { onDelete: "cascade" }),
    studentId: integer("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    senderId: integer("sender_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    flagged: boolean("flagged").notNull().default(false),
    flagReason: text("flag_reason"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("tutor_messages_pair_idx").on(t.tutorId, t.studentId)],
);

// ───────────────────────────── 4. Cursos ───────────────────────────────────

export const courses = pgTable(
  "courses",
  {
    id: serial("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    level: text("level").notNull(),
    gradeId: integer("grade_id").references(() => grades.id, { onDelete: "set null" }),
    subjectId: integer("subject_id").references(() => subjects.id, { onDelete: "set null" }),
    category: text("category"),
    status: text("status").notNull().default("draft"), // draft | pending_review | published | archived
    isAiAssisted: boolean("is_ai_assisted").notNull().default(false),
    isDemo: boolean("is_demo").notNull().default(false),
    createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    publishedAt: timestamp("published_at"),
  },
  (t) => [index("courses_status_idx").on(t.status)],
);

export const modules = pgTable("modules", {
  id: serial("id").primaryKey(),
  courseId: integer("course_id")
    .notNull()
    .references(() => courses.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  order: integer("order").notNull().default(1),
});

export const lessons = pgTable("lessons", {
  id: serial("id").primaryKey(),
  moduleId: integer("module_id")
    .notNull()
    .references(() => modules.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  content: text("content").notNull(),
  order: integer("order").notNull().default(1),
  aiGenerated: boolean("ai_generated").notNull().default(false),
  reviewStatus: text("review_status").notNull().default("approved"), // approved | pending_review
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const enrollments = pgTable(
  "enrollments",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    courseId: integer("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("active"), // active | completed
    progress: integer("progress").notNull().default(0),
    lastLessonId: integer("last_lesson_id"),
    enrolledAt: timestamp("enrolled_at").notNull().defaultNow(),
    completedAt: timestamp("completed_at"),
  },
  (t) => [uniqueIndex("enrollments_uq").on(t.userId, t.courseId)],
);

export const lessonProgress = pgTable(
  "lesson_progress",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    lessonId: integer("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    completedAt: timestamp("completed_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("lesson_progress_uq").on(t.userId, t.lessonId)],
);

// ─────────────────── 5. Biblioteca digital e pedidos ───────────────────────

export const libraryItems = pgTable(
  "library_items",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    author: text("author"),
    publisher: text("publisher"),
    edition: text("edition"),
    year: integer("year"),
    level: text("level"),
    gradeId: integer("grade_id").references(() => grades.id, { onDelete: "set null" }),
    subjectId: integer("subject_id").references(() => subjects.id, { onDelete: "set null" }),
    category: text("category"),
    language: text("language").notNull().default("pt"),
    license: text("license"),
    description: text("description"),
    fileDocumentId: integer("file_document_id"),
    status: text("status").notNull().default("published"), // published | hidden
    isDemo: boolean("is_demo").notNull().default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("library_status_idx").on(t.status)],
);

export const materialRequests = pgTable("material_requests", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  author: text("author"),
  level: text("level"),
  gradeId: integer("grade_id").references(() => grades.id, { onDelete: "set null" }),
  subjectId: integer("subject_id").references(() => subjects.id, { onDelete: "set null" }),
  notes: text("notes"),
  status: text("status").notNull().default("pendente"), // pendente | em_preparacao | disponibilizado | rejeitado
  adminNote: text("admin_note"),
  libraryItemId: integer("library_item_id").references(() => libraryItems.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ───────────────── 6. Base de conhecimentos (RAG) ──────────────────────────

export const knowledgeDocuments = pgTable(
  "knowledge_documents",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    author: text("author"),
    publisher: text("publisher"),
    edition: text("edition"),
    country: text("country").notNull().default("Moçambique"),
    level: text("level"),
    gradeId: integer("grade_id").references(() => grades.id, { onDelete: "set null" }),
    subjectId: integer("subject_id").references(() => subjects.id, { onDelete: "set null" }),
    chapter: text("chapter"),
    topic: text("topic"),
    language: text("language").notNull().default("pt"),
    license: text("license"),
    licenseBasis: text("license_basis").notNull(), // autorização do editor | domínio público | licença aberta | uso interno
    status: text("status").notNull().default("pending"), // pending | processing | ready | approved | rejected | failed
    fileName: text("file_name"),
    fileMime: text("file_mime"),
    fileSize: integer("file_size"),
    storagePath: text("storage_path"),
    pageCount: integer("page_count").notNull().default(0),
    chunkCount: integer("chunk_count").notNull().default(0),
    ocrStatus: text("ocr_status").notNull().default("pending"), // not_needed | pending | done | failed | unavailable
    ocrNote: text("ocr_note"),
    errorMessage: text("error_message"),
    isDemo: boolean("is_demo").notNull().default(false),
    uploadedBy: integer("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    approvedBy: integer("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at"),
    rejectedReason: text("rejected_reason"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("kd_status_idx").on(t.status), index("kd_grade_subject_idx").on(t.gradeId, t.subjectId)],
);

export const documentPages = pgTable(
  "document_pages",
  {
    id: serial("id").primaryKey(),
    documentId: integer("document_id")
      .notNull()
      .references(() => knowledgeDocuments.id, { onDelete: "cascade" }),
    pageNumber: integer("page_number").notNull(),
    chunkIndex: integer("chunk_index").notNull().default(0),
    content: text("content").notNull(),
    embedding: jsonb("embedding").$type<number[] | null>(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("dp_doc_page_idx").on(t.documentId, t.pageNumber)],
);

// ───────────────────────────── 7. Educa IA ─────────────────────────────────

export interface AiSourceRef {
  documentId: number;
  title: string;
  author: string | null;
  publisher: string | null;
  edition: string | null;
  page: number;
  excerpt: string;
  isDemo: boolean;
  score: number;
}

export interface AiWebSource {
  title: string;
  url: string;
  snippet: string;
  domain: string;
}

export const aiConversations = pgTable(
  "ai_conversations",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("Nova conversa"),
    mode: text("mode").notNull().default("rapida"), // rapida | professor
    gradeId: integer("grade_id").references(() => grades.id, { onDelete: "set null" }),
    subjectId: integer("subject_id").references(() => subjects.id, { onDelete: "set null" }),
    language: text("language").notNull().default("pt"),
    archived: boolean("archived").notNull().default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("aic_user_idx").on(t.userId, t.updatedAt)],
);

export const aiMessages = pgTable(
  "ai_messages",
  {
    id: serial("id").primaryKey(),
    conversationId: integer("conversation_id")
      .notNull()
      .references(() => aiConversations.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // user | assistant
    content: text("content").notNull(),
    mode: text("mode").notNull().default("rapida"),
    sources: jsonb("sources").$type<AiSourceRef[]>().notNull().default([]),
    webSources: jsonb("web_sources").$type<AiWebSource[]>().notNull().default([]),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("aim_conv_idx").on(t.conversationId, t.createdAt)],
);

/** Memória académica individual — nunca partilhada entre estudantes. */
export const aiMemory = pgTable(
  "ai_memory",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // materia | dificuldade | objectivo | resultado | ponto_estudo
    topic: text("topic").notNull(),
    summary: text("summary").notNull(),
    subjectId: integer("subject_id").references(() => subjects.id, { onDelete: "set null" }),
    conversationId: integer("conversation_id").references(() => aiConversations.id, { onDelete: "set null" }),
    lastStudiedAt: timestamp("last_studied_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("aimem_user_idx").on(t.userId, t.lastStudiedAt)],
);

export const aiUsageLogs = pgTable(
  "ai_usage_logs",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
    conversationId: integer("conversation_id"),
    provider: text("provider").notNull(),
    model: text("model"),
    operation: text("operation").notNull(), // chat | embedding | vision | web_search | image
    tokensIn: integer("tokens_in").notNull().default(0),
    tokensOut: integer("tokens_out").notNull().default(0),
    estimatedCostUsd: doublePrecision("estimated_cost_usd").notNull().default(0),
    status: text("status").notNull(), // ok | error | not_configured
    error: text("error"),
    durationMs: integer("duration_ms").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("aiusage_created_idx").on(t.createdAt)],
);

export const aiFeedback = pgTable("ai_feedback", {
  id: serial("id").primaryKey(),
  messageId: integer("message_id")
    .notNull()
    .references(() => aiMessages.id, { onDelete: "cascade" }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  rating: text("rating").notNull(), // up | down
  reason: text("reason"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// ──────────────── 8. Exercícios, avaliações e exames ───────────────────────

export const exercises = pgTable(
  "exercises",
  {
    id: serial("id").primaryKey(),
    gradeId: integer("grade_id").references(() => grades.id, { onDelete: "set null" }),
    subjectId: integer("subject_id").references(() => subjects.id, { onDelete: "set null" }),
    topic: text("topic").notNull(),
    title: text("title").notNull(),
    statement: text("statement").notNull(),
    type: text("type").notNull().default("multiple"), // multiple | truefalse | short | calc | open
    options: jsonb("options").$type<string[]>().notNull().default([]),
    correctAnswer: text("correct_answer").notNull(),
    solutionSteps: text("solution_steps").notNull(),
    explanation: text("explanation"),
    difficulty: integer("difficulty").notNull().default(1),
    isDemo: boolean("is_demo").notNull().default(false),
    status: text("status").notNull().default("published"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("ex_filter_idx").on(t.gradeId, t.subjectId, t.status)],
);

export const exerciseAttempts = pgTable(
  "exercise_attempts",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    exerciseId: integer("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "cascade" }),
    answer: text("answer").notNull(),
    isCorrect: boolean("is_correct").notNull().default(false),
    feedback: text("feedback"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("exa_user_idx").on(t.userId, t.createdAt)],
);

export const assessments = pgTable(
  "assessments",
  {
    id: serial("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    description: text("description"),
    kind: text("kind").notNull().default("teste"), // teste | exame_oficial | simulacao | questionario
    gradeId: integer("grade_id").references(() => grades.id, { onDelete: "set null" }),
    subjectId: integer("subject_id").references(() => subjects.id, { onDelete: "set null" }),
    topic: text("topic"),
    year: integer("year"),
    durationMinutes: integer("duration_minutes").notNull().default(30),
    isOfficial: boolean("is_official").notNull().default(false),
    isAiGenerated: boolean("is_ai_generated").notNull().default(false),
    isDemo: boolean("is_demo").notNull().default(false),
    status: text("status").notNull().default("draft"), // draft | pending_review | published
    createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("asm_filter_idx").on(t.gradeId, t.subjectId, t.status)],
);

export const assessmentQuestions = pgTable("assessment_questions", {
  id: serial("id").primaryKey(),
  assessmentId: integer("assessment_id")
    .notNull()
    .references(() => assessments.id, { onDelete: "cascade" }),
  order: integer("order").notNull().default(1),
  type: text("type").notNull().default("multiple"), // multiple | truefalse | short | calc | open
  prompt: text("prompt").notNull(),
  options: jsonb("options").$type<string[]>().notNull().default([]),
  correctAnswer: text("correct_answer").notNull(),
  points: doublePrecision("points").notNull().default(1),
  criteria: text("criteria"),
  explanation: text("explanation"),
});

export const assessmentAttempts = pgTable(
  "assessment_attempts",
  {
    id: serial("id").primaryKey(),
    assessmentId: integer("assessment_id")
      .notNull()
      .references(() => assessments.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("in_progress"), // in_progress | submitted
    startedAt: timestamp("started_at").notNull().defaultNow(),
    submittedAt: timestamp("submitted_at"),
    score: doublePrecision("score").notNull().default(0),
    maxScore: doublePrecision("max_score").notNull().default(0),
    percentage: doublePrecision("percentage").notNull().default(0),
    needsHumanReview: boolean("needs_human_review").notNull().default(false),
    timeSpentSeconds: integer("time_spent_seconds").notNull().default(0),
  },
  (t) => [index("asma_user_idx").on(t.userId, t.startedAt)],
);

export const assessmentAnswers = pgTable("assessment_answers", {
  id: serial("id").primaryKey(),
  attemptId: integer("attempt_id")
    .notNull()
    .references(() => assessmentAttempts.id, { onDelete: "cascade" }),
  questionId: integer("question_id")
    .notNull()
    .references(() => assessmentQuestions.id, { onDelete: "cascade" }),
  answer: text("answer").notNull().default(""),
  isCorrect: boolean("is_correct").notNull().default(false),
  awardedPoints: doublePrecision("awarded_points").notNull().default(0),
  feedback: text("feedback"),
  needsReview: boolean("needs_review").notNull().default(false),
});

// ────────────────── 9. Comunidade, denúncias, bloqueios ────────────────────

export const communityPosts = pgTable(
  "community_posts",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    gradeId: integer("grade_id").references(() => grades.id, { onDelete: "set null" }),
    subjectId: integer("subject_id").references(() => subjects.id, { onDelete: "set null" }),
    topic: text("topic"),
    title: text("title").notNull(),
    body: text("body").notNull(),
    imageUrl: text("image_url"),
    isSolved: boolean("is_solved").notNull().default(false),
    bestCommentId: integer("best_comment_id"),
    status: text("status").notNull().default("visible"), // visible | hidden | locked
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("cp_filter_idx").on(t.status, t.gradeId, t.subjectId)],
);

export const communityComments = pgTable("community_comments", {
  id: serial("id").primaryKey(),
  postId: integer("post_id")
    .notNull()
    .references(() => communityPosts.id, { onDelete: "cascade" }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  body: text("body").notNull(),
  imageUrl: text("image_url"),
  isTutor: boolean("is_tutor").notNull().default(false),
  status: text("status").notNull().default("visible"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const reports = pgTable(
  "reports",
  {
    id: serial("id").primaryKey(),
    reporterId: integer("reporter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetType: text("target_type").notNull(), // post | comment | message | user | tutor
    targetId: integer("target_id").notNull(),
    reason: text("reason").notNull(),
    details: text("details"),
    status: text("status").notNull().default("open"), // open | resolved | dismissed
    resolvedBy: integer("resolved_by").references(() => users.id, { onDelete: "set null" }),
    resolution: text("resolution"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at"),
  },
  (t) => [index("reports_status_idx").on(t.status)],
);

export const userBlocks = pgTable(
  "user_blocks",
  {
    id: serial("id").primaryKey(),
    blockerId: integer("blocker_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    blockedId: integer("blocked_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("user_blocks_uq").on(t.blockerId, t.blockedId)],
);

// ─────────────────────────── 10. Certificados ──────────────────────────────

export const certificates = pgTable(
  "certificates",
  {
    id: serial("id").primaryKey(),
    code: text("code").notNull().unique(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // curso | formacao | avaliacao | programa
    title: text("title").notNull(),
    description: text("description"),
    courseId: integer("course_id").references(() => courses.id, { onDelete: "set null" }),
    assessmentAttemptId: integer("assessment_attempt_id").references(() => assessmentAttempts.id, {
      onDelete: "set null",
    }),
    issuedAt: timestamp("issued_at").notNull().defaultNow(),
    revoked: boolean("revoked").notNull().default(false),
    revokedReason: text("revoked_reason"),
    isDemo: boolean("is_demo").notNull().default(false),
  },
  (t) => [index("cert_user_idx").on(t.userId)],
);

// ──────────────────── 11. Subscrições e pagamentos ─────────────────────────

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    plan: text("plan").notNull(), // diario | semanal | mensal
    priceMtn: integer("price_mtn").notNull(),
    status: text("status").notNull().default("pending"), // pending | active | expired | cancelled
    startsAt: timestamp("starts_at"),
    endsAt: timestamp("ends_at"),
    paymentId: integer("payment_id"),
    isDemo: boolean("is_demo").notNull().default(false),
    grantedBy: integer("granted_by").references(() => users.id, { onDelete: "set null" }),
    grantReason: text("grant_reason"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("sub_user_idx").on(t.userId, t.status)],
);

export const payments = pgTable(
  "payments",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(), // mpesa | emola | mkesh
    plan: text("plan").notNull(),
    amountMtn: integer("amount_mtn").notNull(),
    currency: text("currency").notNull().default("MZN"),
    reference: text("reference").notNull().unique(),
    externalRef: text("external_ref"),
    phone: text("phone"),
    status: text("status").notNull().default("pending"), // pending | confirmed | failed | cancelled | expired
    signatureVerified: boolean("signature_verified").notNull().default(false),
    manualConfirmation: boolean("manual_confirmation").notNull().default(false),
    rawPayload: jsonb("raw_payload").$type<Record<string, unknown>>().notNull().default({}),
    confirmedAt: timestamp("confirmed_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("pay_user_idx").on(t.userId, t.createdAt), index("pay_status_idx").on(t.status)],
);

export const paymentWebhookEvents = pgTable(
  "payment_webhook_events",
  {
    id: serial("id").primaryKey(),
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    signatureValid: boolean("signature_valid").notNull().default(false),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").notNull().default("received"), // received | processed | duplicate | rejected
    processedAt: timestamp("processed_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("pwe_uq").on(t.provider, t.eventId)],
);

// ───────── 12. Notificações, auditoria, configurações, ficheiros ───────────

export const notifications = pgTable(
  "notifications",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    link: text("link"),
    essential: boolean("essential").notNull().default(false),
    readAt: timestamp("read_at"),
    emailStatus: text("email_status").notNull().default("skipped"), // sent | not_configured | failed | skipped
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("notif_user_idx").on(t.userId, t.createdAt)],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: serial("id").primaryKey(),
    actorId: integer("actor_id").references(() => users.id, { onDelete: "set null" }),
    actorRole: text("actor_role"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    ip: text("ip"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("audit_created_idx").on(t.createdAt)],
);

export const systemSettings = pgTable("system_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull().default({}),
  updatedBy: integer("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const uploads = pgTable("uploads", {
  id: serial("id").primaryKey(),
  ownerId: integer("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  purpose: text("purpose").notNull(), // ai_image | ai_document | community | tutor_application | profile | library
  fileName: text("file_name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  storagePath: text("storage_path").notNull(),
  visibility: text("visibility").notNull().default("private"), // private | community | admin
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
