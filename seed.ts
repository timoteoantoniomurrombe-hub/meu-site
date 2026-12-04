/**
 * Dados iniciais do EDUCA MOZ.
 *
 * IMPORTANTE: todo o conteúdo educativo criado aqui é ORIGINAL e está identificado
 * como demonstração (isDemo = true). Não representa manuais oficiais, exames
 * nacionais, livros reais nem pagamentos reais.
 */
import { db } from "@/db";
import {
  aiMemory,
  assessmentQuestions,
  assessments,
  communityComments,
  communityPosts,
  courses,
  documentPages,
  enrollments,
  exercises,
  grades,
  knowledgeDocuments,
  lessons,
  libraryItems,
  modules,
  notifications,
  profiles,
  subjects,
  subscriptions,
  tutorApplications,
  tutorReviews,
  tutors,
  users,
} from "@/db/schema";
import { count, eq } from "drizzle-orm";
import { hashPassword } from "@/lib/crypto";
import { DEMO_ACCOUNTS, PLANS } from "@/lib/constants";

const GRADES = [
  ...[1, 2, 3, 4, 5, 6].map((n, i) => ({ code: String(n), name: `${n}.ª classe`, level: "primario", order: i + 1 })),
  ...[7, 8, 9, 10, 11, 12].map((n, i) => ({ code: String(n), name: `${n}.ª classe`, level: "secundario", order: i + 7 })),
  { code: "tecnico", name: "Ensino Técnico-Profissional", level: "tecnico", order: 13 },
  { code: "superior", name: "Ensino Superior", level: "superior", order: 14 },
];

const SUBJECTS = [
  "Português",
  "Matemática",
  "Física",
  "Química",
  "Biologia",
  "História de Moçambique",
  "Geografia",
  "Inglês",
  "Francês",
  "Educação Moral e Cívica",
  "Educação Visual e Artes",
  "Tecnologias de Informação e Comunicação",
  "Literatura",
  "Filosofia",
  "Economia",
  "Contabilidade e Gestão",
  "Anatomia e Saúde",
  "Metodologia de Investigação",
];

const DEMO_MATH_PAGES = [
  "Equações do 2.º grau — definição. Uma equação do 2.º grau (ou equação quadrática) é uma equação polinomial de grau 2, isto é, da forma ax² + bx + c = 0, em que a, b e c são números reais e a ≠ 0. O valor a chama-se coeficiente do termo quadrático, b coeficiente do termo linear e c termo independente. Exemplo: 2x² − 5x + 2 = 0.",
  "Resolução pela fórmula resolvente. As soluções de ax² + bx + c = 0 são dadas por x = (−b ± √(b² − 4ac)) / (2a). A expressão Δ = b² − 4ac chama-se discriminante. Se Δ > 0, a equação tem duas soluções reais distintas; se Δ = 0, tem uma solução real dupla; se Δ < 0, não tem soluções reais. Exemplo: em 2x² − 5x + 2 = 0, Δ = 25 − 16 = 9, logo x = (5 ± 3) / 4, ou seja, x = 2 ou x = 1/2.",
  "Equações incompletas. Quando b = 0, a equação ax² + c = 0 resolve-se isolando x². Quando c = 0, ax² + bx = 0 resolve-se pondo x em evidência: x(ax + b) = 0, pelo que x = 0 ou x = −b/a. Exercício resolvido: x² − 9 = 0 ⇒ x² = 9 ⇒ x = 3 ou x = −3.",
];

const DEMO_BIO_PAGES = [
  "Fotossíntese — definição. A fotossíntese é o processo pelo qual as plantas verdes, as algas e algumas cianobactérias transformam a energia luminosa em energia química, produzindo glicose (C₆H₁₂O₆) a partir de gás carbónico (CO₂) e água (H₂O), libertando oxigénio (O₂). Ocorre nos cloroplastos, organelos que contêm clorofila, um pigmento verde que absorve sobretudo luz azul e vermelha.",
  "Equação geral e fases. A equação global da fotossíntese é: 6 CO₂ + 6 H₂O + luz → C₆H₁₂O₆ + 6 O₂. O processo divide-se em duas fases: a fase fotoquímica (dependente da luz), que ocorre nos tilacoides e produz ATP, NADPH e O₂, e a fase química (ciclo de Calvin), que ocorre no estroma e usa o ATP e o NADPH para fixar o CO₂ e formar glicose.",
  "Factores que influenciam a fotossíntese. A intensidade luminosa, a concentração de CO₂ e a temperatura são os principais factores. O aumento da intensidade luminosa aumenta a taxa de fotossíntese até atingir um ponto de saturação. Acima de cerca de 40 °C, as enzimas desnaturam e a taxa diminui.",
];

const DEMO_PT_PAGES = [
  "O texto argumentativo. O texto argumentativo é um texto em que o autor defende um ponto de vista (tese) sobre um tema, apresentando argumentos e exemplos para o justificar. A sua estrutura habitual compreende: introdução (contextualização e tese), desenvolvimento (argumentos, contra-argumentos e refutação) e conclusão (síntese e reforço da tese).",
  "Marcadores discursivos. Na argumentação usam-se conectores para organizar o raciocínio: para acrescentar ideias — além disso, por outro lado; para apresentar causas — porque, visto que, uma vez que; para opor — mas, porém, no entanto, embora; para concluir — portanto, por conseguinte, em suma. Exemplo: «A leitura diária melhora o vocabulário; por conseguinte, contribui para o sucesso escolar.»",
];

export async function ensureSeeded(): Promise<void> {
  const [{ value }] = await db.select({ value: count() }).from(grades);
  if (Number(value) === 0) {
    await db.insert(grades).values(GRADES).onConflictDoNothing();
  }
  const [{ value: subjCount }] = await db.select({ value: count() }).from(subjects);
  if (Number(subjCount) === 0) {
    await db
      .insert(subjects)
      .values(
        SUBJECTS.map((name, i) => ({
          slug: name
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-"),
          name,
          level: "all",
          order: i + 1,
        })),
      )
      .onConflictDoNothing();
  }

  const [{ value: userCount }] = await db.select({ value: count() }).from(users);
  if (Number(userCount) > 0) return;

  const gradeByCode = async (code: string) => {
    const [g] = await db.select().from(grades).where(eq(grades.code, code)).limit(1);
    return g?.id ?? null;
  };
  const subjectByName = async (name: string) => {
    const [s] = await db.select().from(subjects).where(eq(subjects.name, name)).limit(1);
    return s?.id ?? null;
  };

  const g10 = await gradeByCode("10");
  const g12 = await gradeByCode("12");
  const mat = await subjectByName("Matemática");
  const bio = await subjectByName("Biologia");
  const por = await subjectByName("Português");
  const qui = await subjectByName("Química");

  const passwordHash = await hashPassword(DEMO_ACCOUNTS.student.password);

  const [admin] = await db
    .insert(users)
    .values({
      email: DEMO_ACCOUNTS.admin.email,
      passwordHash,
      role: "admin",
      adminLevel: "super",
      emailVerified: true,
      isDemo: true,
    })
    .returning();
  await db.insert(profiles).values({
    userId: admin.id,
    fullName: "Administração de Demonstração",
    ageGroup: "18+",
    province: "Maputo (cidade)",
    educationLevel: "superior",
  });

  const [student] = await db
    .insert(users)
    .values({ email: DEMO_ACCOUNTS.student.email, passwordHash, role: "student", emailVerified: true, isDemo: true })
    .returning();
  await db.insert(profiles).values({
    userId: student.id,
    fullName: "Estudante de Demonstração",
    ageGroup: "16-17",
    isMinor: true,
    province: "Maputo (cidade)",
    district: "KaMpfumo",
    school: "Escola Secundária de Demonstração",
    educationLevel: "secundario",
    gradeOrCourse: "10.ª classe",
    interests: ["Matemática", "Biologia", "Português"],
    guardianEmail: "encarregado.demo@educamoz.org",
    guardianConsent: true,
  });

  const [tutorUser] = await db
    .insert(users)
    .values({ email: DEMO_ACCOUNTS.tutor.email, passwordHash, role: "tutor", emailVerified: true, isDemo: true })
    .returning();
  await db.insert(profiles).values({
    userId: tutorUser.id,
    fullName: "Explicador de Demonstração",
    ageGroup: "18+",
    province: "Sofala",
    educationLevel: "superior",
    institution: "Instituição de Demonstração",
  });

  // Subscrição de demonstração (não corresponde a nenhum pagamento real)
  const now = new Date();
  await db.insert(subscriptions).values({
    userId: student.id,
    plan: "mensal",
    priceMtn: PLANS.mensal.priceMtn,
    status: "active",
    startsAt: now,
    endsAt: new Date(now.getTime() + PLANS.mensal.durationHours * 3600 * 1000),
    isDemo: true,
    grantedBy: admin.id,
    grantReason: "Acesso de demonstração criado pelo seed — não corresponde a um pagamento.",
  });

  // Documentos da base de conhecimentos (demonstração)
  const docs = [
    {
      title: "Ficha de demonstração — Matemática, 10.ª classe",
      author: "Equipa Educa Moz (conteúdo de teste)",
      publisher: "EDUCA MOZ",
      edition: "Demonstração",
      gradeId: g10,
      subjectId: mat,
      chapter: "Álgebra",
      topic: "Equações do 2.º grau",
      pages: DEMO_MATH_PAGES,
    },
    {
      title: "Ficha de demonstração — Biologia, 10.ª classe",
      author: "Equipa Educa Moz (conteúdo de teste)",
      publisher: "EDUCA MOZ",
      edition: "Demonstração",
      gradeId: g10,
      subjectId: bio,
      chapter: "Biologia celular",
      topic: "Fotossíntese",
      pages: DEMO_BIO_PAGES,
    },
    {
      title: "Ficha de demonstração — Português, 12.ª classe",
      author: "Equipa Educa Moz (conteúdo de teste)",
      publisher: "EDUCA MOZ",
      edition: "Demonstração",
      gradeId: g12,
      subjectId: por,
      chapter: "Produção de textos",
      topic: "O texto argumentativo",
      pages: DEMO_PT_PAGES,
    },
  ];

  const docIds: number[] = [];
  for (const d of docs) {
    const [doc] = await db
      .insert(knowledgeDocuments)
      .values({
        title: d.title,
        author: d.author,
        publisher: d.publisher,
        edition: d.edition,
        country: "Moçambique",
        level: d.gradeId === g12 ? "secundario" : "secundario",
        gradeId: d.gradeId,
        subjectId: d.subjectId,
        chapter: d.chapter,
        topic: d.topic,
        language: "pt",
        license: "Conteúdo original de demonstração",
        licenseBasis: "uso interno",
        status: "approved",
        fileName: null,
        fileMime: "text/plain",
        pageCount: d.pages.length,
        chunkCount: d.pages.length,
        ocrStatus: "not_needed",
        isDemo: true,
        uploadedBy: admin.id,
        approvedBy: admin.id,
        approvedAt: now,
      })
      .returning();
    docIds.push(doc.id);
    await db.insert(documentPages).values(
      d.pages.map((content, i) => ({ documentId: doc.id, pageNumber: i + 1, chunkIndex: 0, content })),
    );
    await db.insert(libraryItems).values({
      title: d.title,
      author: d.author,
      publisher: d.publisher,
      edition: d.edition,
      year: now.getFullYear(),
      level: "secundario",
      gradeId: d.gradeId,
      subjectId: d.subjectId,
      category: "Fichas de demonstração",
      language: "pt",
      license: "Conteúdo original de demonstração",
      description:
        "Documento de demonstração criado para testar a plataforma. Não corresponde a nenhum manual escolar oficial.",
      fileDocumentId: doc.id,
      status: "published",
      isDemo: true,
    });
  }

  // Cursos de demonstração
  const courseSeed = [
    {
      slug: "demo-matematica-equacoes-2-grau",
      title: "Matemática — Equações do 2.º grau (demonstração)",
      description:
        "Curso de demonstração sobre equações quadráticas: definição, discriminante, fórmula resolvente e equações incompletas.",
      gradeId: g10,
      subjectId: mat,
      category: "Álgebra",
      modules: [
        {
          title: "Conceitos fundamentais",
          lessons: [
            {
              title: "O que é uma equação do 2.º grau?",
              content:
                "Uma **equação do 2.º grau** (ou quadrática) é uma equação da forma `ax² + bx + c = 0`, em que `a ≠ 0`.\n\n- `a` — coeficiente do termo quadrático\n- `b` — coeficiente do termo linear\n- `c` — termo independente\n\nExemplo: `2x² − 5x + 2 = 0`.\n\n> Conteúdo de demonstração criado pela equipa Educa Moz.",
            },
            {
              title: "O discriminante",
              content:
                "O **discriminante** é `Δ = b² − 4ac`.\n\n| Valor de Δ | Número de soluções reais |\n|---|---|\n| Δ > 0 | duas soluções distintas |\n| Δ = 0 | uma solução dupla |\n| Δ < 0 | nenhuma solução real |\n\nExemplo: em `2x² − 5x + 2 = 0`, `Δ = 25 − 16 = 9`.",
            },
          ],
        },
        {
          title: "Resolução e aplicações",
          lessons: [
            {
              title: "Fórmula resolvente",
              content:
                "As soluções são dadas por `x = (−b ± √Δ) / (2a)`.\n\n**Exemplo resolvido:** `2x² − 5x + 2 = 0`\n\n1. `Δ = (−5)² − 4·2·2 = 9`\n2. `x = (5 ± 3) / 4`\n3. `x = 2` ou `x = 1/2`",
            },
            {
              title: "Equações incompletas",
              content:
                "Se `b = 0`: isola-se `x²`. Exemplo: `x² − 9 = 0 ⇒ x = 3` ou `x = −3`.\n\nSe `c = 0`: põe-se `x` em evidência: `x(ax + b) = 0`, logo `x = 0` ou `x = −b/a`.",
            },
          ],
        },
      ],
    },
    {
      slug: "demo-biologia-fotossintese",
      title: "Biologia — Fotossíntese (demonstração)",
      description: "Curso de demonstração sobre a fotossíntese: definição, fases, equação global e factores influentes.",
      gradeId: g10,
      subjectId: bio,
      category: "Biologia celular",
      modules: [
        {
          title: "Compreender a fotossíntese",
          lessons: [
            {
              title: "Definição e organelo",
              content:
                "A **fotossíntese** transforma energia luminosa em energia química, produzindo glicose a partir de CO₂ e água, com libertação de O₂.\n\nOcorre nos **cloroplastos**, que contêm **clorofila**.",
            },
            {
              title: "Fases e factores",
              content:
                "Equação global: `6 CO₂ + 6 H₂O + luz → C₆H₁₂O₆ + 6 O₂`.\n\n1. **Fase fotoquímica** (tilacoides): produz ATP, NADPH e O₂.\n2. **Ciclo de Calvin** (estroma): fixa o CO₂ e forma glicose.\n\nFactores: intensidade luminosa, concentração de CO₂ e temperatura.",
            },
          ],
        },
      ],
    },
  ];

  let firstCourseId: number | null = null;
  let firstLessonId: number | null = null;
  for (const c of courseSeed) {
    const [course] = await db
      .insert(courses)
      .values({
        slug: c.slug,
        title: c.title,
        description: c.description,
        level: "secundario",
        gradeId: c.gradeId,
        subjectId: c.subjectId,
        category: c.category,
        status: "published",
        isDemo: true,
        createdBy: admin.id,
        publishedAt: now,
      })
      .returning();
    if (!firstCourseId) firstCourseId = course.id;
    let mOrder = 1;
    for (const m of c.modules) {
      const [mod] = await db.insert(modules).values({ courseId: course.id, title: m.title, order: mOrder++ }).returning();
      let lOrder = 1;
      for (const l of m.lessons) {
        const [lesson] = await db
          .insert(lessons)
          .values({ moduleId: mod.id, title: l.title, content: l.content, order: lOrder++ })
          .returning();
        if (!firstLessonId) firstLessonId = lesson.id;
      }
    }
  }
  if (firstCourseId) {
    await db.insert(enrollments).values({ userId: student.id, courseId: firstCourseId, progress: 0 });
  }

  // Exercícios de demonstração
  await db.insert(exercises).values([
    {
      gradeId: g10,
      subjectId: mat,
      topic: "Equações do 2.º grau",
      title: "Soluções de uma equação quadrática",
      statement: "Quais são as soluções da equação x² − 5x + 6 = 0?",
      type: "multiple",
      options: ["A) 1 e 6", "B) 2 e 3", "C) −2 e −3", "D) 0 e 5"],
      correctAnswer: "B",
      solutionSteps:
        "1. Identificar os coeficientes: a = 1, b = −5, c = 6.\n2. Calcular o discriminante: Δ = 25 − 24 = 1.\n3. Aplicar a fórmula: x = (5 ± 1) / 2.\n4. Logo, x = 3 ou x = 2.",
      explanation: "Substituindo: 3² − 5·3 + 6 = 0 e 2² − 5·2 + 6 = 0.",
      difficulty: 2,
      isDemo: true,
    },
    {
      gradeId: g10,
      subjectId: mat,
      topic: "Equações do 2.º grau",
      title: "Cálculo do discriminante",
      statement: "Calcula o discriminante (Δ) da equação 2x² − 5x + 2 = 0.",
      type: "calc",
      options: [],
      correctAnswer: "9",
      solutionSteps: "Δ = b² − 4ac = (−5)² − 4·2·2 = 25 − 16 = 9.",
      explanation: "Como Δ > 0, a equação tem duas soluções reais distintas.",
      difficulty: 1,
      isDemo: true,
    },
    {
      gradeId: g10,
      subjectId: mat,
      topic: "Equações do 2.º grau",
      title: "Natureza das soluções",
      statement: "Verdadeiro ou falso: uma equação do 2.º grau com discriminante negativo não tem soluções reais.",
      type: "truefalse",
      options: ["Verdadeiro", "Falso"],
      correctAnswer: "Verdadeiro",
      solutionSteps: "Se Δ < 0, a raiz quadrada de Δ não é um número real, logo não existem soluções reais.",
      difficulty: 1,
      isDemo: true,
    },
    {
      gradeId: g10,
      subjectId: bio,
      topic: "Fotossíntese",
      title: "Organelo da fotossíntese",
      statement: "Em que organelo das células vegetais ocorre a fotossíntese?",
      type: "multiple",
      options: ["A) Mitocôndria", "B) Cloroplasto", "C) Núcleo", "D) Ribossoma"],
      correctAnswer: "B",
      solutionSteps: "A fotossíntese ocorre nos cloroplastos, que contêm clorofila.",
      difficulty: 1,
      isDemo: true,
    },
    {
      gradeId: g12,
      subjectId: por,
      topic: "O texto argumentativo",
      title: "Tipo de texto",
      statement: "Como se chama o texto em que o autor defende um ponto de vista apresentando argumentos?",
      type: "short",
      options: [],
      correctAnswer: "texto argumentativo",
      solutionSteps: "É o texto argumentativo: apresenta tese, argumentos e conclusão.",
      difficulty: 1,
      isDemo: true,
    },
    {
      gradeId: g10,
      subjectId: qui,
      topic: "Substâncias e fórmulas químicas",
      title: "Fórmula da água",
      statement: "Qual é a fórmula química da água?",
      type: "multiple",
      options: ["A) CO₂", "B) H₂O", "C) O₂", "D) NaCl"],
      correctAnswer: "B",
      solutionSteps: "A molécula de água é formada por dois átomos de hidrogénio e um de oxigénio: H₂O.",
      difficulty: 1,
      isDemo: true,
    },
  ]);

  // Avaliações de demonstração (nenhuma é prova oficial)
  const [sim] = await db
    .insert(assessments)
    .values({
      slug: "demo-simulacao-matematica-10",
      title: "Simulação de demonstração — Matemática, 10.ª classe",
      description:
        "Simulação de demonstração criada para testar a plataforma. Não é uma prova oficial nem um exame nacional.",
      kind: "simulacao",
      gradeId: g10,
      subjectId: mat,
      topic: "Equações do 2.º grau",
      durationMinutes: 20,
      isOfficial: false,
      isAiGenerated: false,
      isDemo: true,
      status: "published",
      createdBy: admin.id,
    })
    .returning();
  await db.insert(assessmentQuestions).values([
    {
      assessmentId: sim.id,
      order: 1,
      type: "multiple",
      prompt: "Na equação 3x² − 7x + 2 = 0, qual é o coeficiente do termo linear?",
      options: ["A) 3", "B) −7", "C) 2", "D) 0"],
      correctAnswer: "B",
      points: 2,
      explanation: "O coeficiente do termo linear é b = −7.",
    },
    {
      assessmentId: sim.id,
      order: 2,
      type: "truefalse",
      prompt: "Se Δ = 0, a equação do 2.º grau tem uma solução real dupla.",
      options: ["Verdadeiro", "Falso"],
      correctAnswer: "Verdadeiro",
      points: 2,
      explanation: "Com Δ = 0, x = −b / (2a), uma única solução repetida.",
    },
    {
      assessmentId: sim.id,
      order: 3,
      type: "calc",
      prompt: "Calcula o discriminante de x² − 4x + 4 = 0.",
      options: [],
      correctAnswer: "0",
      points: 3,
      explanation: "Δ = 16 − 16 = 0.",
    },
    {
      assessmentId: sim.id,
      order: 4,
      type: "short",
      prompt: "Quantas soluções reais tem uma equação do 2.º grau com Δ > 0?",
      options: [],
      correctAnswer: "duas",
      points: 2,
      explanation: "Duas soluções reais distintas.",
    },
    {
      assessmentId: sim.id,
      order: 5,
      type: "open",
      prompt: "Explica, por palavras tuas, como resolverias x² − 9 = 0 sem usar a fórmula resolvente.",
      options: [],
      correctAnswer: "Isolar x² = 9 e aplicar a raiz quadrada: x = 3 ou x = −3.",
      points: 3,
      criteria: "Mencionar o isolamento de x² e as duas raízes (positiva e negativa).",
      explanation: "Basta isolar x² e extrair a raiz quadrada dos dois lados.",
    },
  ]);

  const [quiz] = await db
    .insert(assessments)
    .values({
      slug: "demo-questionario-biologia-10",
      title: "Questionário de demonstração — Biologia, 10.ª classe",
      description: "Questionário de demonstração sobre fotossíntese. Não é uma prova oficial.",
      kind: "questionario",
      gradeId: g10,
      subjectId: bio,
      topic: "Fotossíntese",
      durationMinutes: 10,
      isOfficial: false,
      isDemo: true,
      status: "published",
      createdBy: admin.id,
    })
    .returning();
  await db.insert(assessmentQuestions).values([
    {
      assessmentId: quiz.id,
      order: 1,
      type: "multiple",
      prompt: "Qual é o pigmento responsável pela captação da luz nas plantas?",
      options: ["A) Hemoglobina", "B) Clorofila", "C) Melanina", "D) Quitina"],
      correctAnswer: "B",
      points: 2,
      explanation: "A clorofila absorve sobretudo luz azul e vermelha.",
    },
    {
      assessmentId: quiz.id,
      order: 2,
      type: "multiple",
      prompt: "Em que estrutura do cloroplasto ocorre a fase fotoquímica?",
      options: ["A) Estroma", "B) Tilacoides", "C) Parede celular", "D) Vacúolo"],
      correctAnswer: "B",
      points: 2,
      explanation: "A fase fotoquímica ocorre nos tilacoides.",
    },
    {
      assessmentId: quiz.id,
      order: 3,
      type: "truefalse",
      prompt: "A fotossíntese liberta gás carbónico.",
      options: ["Verdadeiro", "Falso"],
      correctAnswer: "Falso",
      points: 2,
      explanation: "A fotossíntese consome CO₂ e liberta O₂.",
    },
  ]);

  // Explicador de demonstração + candidatura pendente
  const [application] = await db
    .insert(tutorApplications)
    .values({
      userId: tutorUser.id,
      fullName: "Explicador de Demonstração",
      age: 29,
      location: "Beira, Sofala",
      formation: "Licenciatura em Ensino de Matemática (instituição de demonstração)",
      experience: "6 anos de explicação voluntária a estudantes do ensino secundário.",
      subjects: ["Matemática", "Física"],
      presentation:
        "Sou professor de Matemática e explico de forma paciente, com muitos exemplos resolvidos passo a passo.",
      documentsNote: "Comprovativos de demonstração (sem documentos reais).",
      status: "approved",
      reviewedBy: admin.id,
      reviewedAt: now,
    })
    .returning();
  const [tutor] = await db
    .insert(tutors)
    .values({
      userId: tutorUser.id,
      applicationId: application.id,
      fullName: "Explicador de Demonstração",
      age: 29,
      location: "Beira, Sofala",
      formation: application.formation,
      experience: application.experience,
      subjects: ["Matemática", "Física"],
      presentation: application.presentation,
      status: "active",
    })
    .returning();
  await db.insert(tutorReviews).values({
    tutorId: tutor.id,
    studentId: student.id,
    rating: 5,
    comment: "Explicação clara e paciente (avaliação de demonstração).",
    priorContact: true,
  });
  await db
    .update(tutors)
    .set({ ratingAvg: 5, ratingCount: 1 })
    .where(eq(tutors.id, tutor.id));

  await db.insert(tutorApplications).values({
    fullName: "Candidatura de Demonstração (pendente)",
    age: 24,
    location: "Nampula",
    formation: "Licenciatura em Biologia (instituição de demonstração)",
    experience: "2 anos de apoio a colegas e monitorias.",
    subjects: ["Biologia", "Química"],
    presentation: "Candidatura criada pelo seed para testar o fluxo de aprovação administrativa.",
    documentsNote: "Sem comprovativos reais.",
    status: "pending",
  });

  // Comunidade
  const [post] = await db
    .insert(communityPosts)
    .values({
      userId: student.id,
      gradeId: g10,
      subjectId: mat,
      topic: "Equações do 2.º grau",
      title: "Como sei quando uma equação do 2.º grau não tem soluções reais?",
      body: "Estava a resolver os exercícios e não percebo como se decide se há soluções ou não. Alguém pode ajudar?",
      status: "visible",
    })
    .returning();
  const [comment] = await db
    .insert(communityComments)
    .values({
      postId: post.id,
      userId: tutorUser.id,
      body: "Calcula o discriminante Δ = b² − 4ac. Se Δ for negativo, não existem soluções reais. Se for zero, há uma solução dupla; se for positivo, há duas.",
      isTutor: true,
    })
    .returning();
  await db
    .update(communityPosts)
    .set({ isSolved: true, bestCommentId: comment.id })
    .where(eq(communityPosts.id, post.id));

  await db.insert(communityPosts).values({
    userId: tutorUser.id,
    gradeId: g10,
    subjectId: bio,
    topic: "Fotossíntese",
    title: "Dúvidas sobre a fase fotoquímica da fotossíntese",
    body: "Deixem aqui as vossas dúvidas sobre a fase fotoquímica. Responderei com exemplos práticos.",
    status: "visible",
  });

  // Memória académica e notificações de demonstração
  await db.insert(aiMemory).values({
    userId: student.id,
    kind: "materia",
    topic: "Equações do 2.º grau",
    summary: "Estudou a definição, o discriminante e a fórmula resolvente (sessão de demonstração).",
    subjectId: mat,
    lastStudiedAt: now,
  });
  await db.insert(notifications).values([
    {
      userId: student.id,
      type: "boas_vindas",
      title: "Bem-vindo ao EDUCA MOZ",
      body: "Esta é uma conta de demonstração. Explora o Educa IA, os cursos e a comunidade.",
      link: "/painel",
      essential: false,
    },
    {
      userId: student.id,
      type: "subscricao_activada",
      title: "Subscrição de demonstração activa",
      body: "Tens acesso às funcionalidades exclusivas através de uma subscrição de demonstração (não corresponde a um pagamento).",
      link: "/subscricao",
      essential: false,
    },
  ]);
}
