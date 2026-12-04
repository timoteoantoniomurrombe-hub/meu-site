# Arquitectura implementada

## Visão geral

Aplicação web full-stack em **Next.js (App Router, TypeScript)** com **PostgreSQL** e **Drizzle ORM**, organizada em módulos independentes.

```
┌──────────────────────────────────────────────────────────────────────┐
│                         FRONTEND (React)                             │
│  Páginas públicas · Painel do estudante · Painel administrativo      │
│  AppShell · Componentes acessíveis · Gráficos SVG · Markdown         │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ fetch JSON (cabeçalho x-em-client, cookie HTTP-only)
┌───────────────────────────────▼──────────────────────────────────────┐
│                      BACKEND (Route Handlers)                        │
│  Dispatcher único: /api/[...slug] → tabela de rotas                  │
│  Autenticação · CSRF · Limitação de pedidos · Validação (Zod)        │
│  Handlers: auth, account, ai, library, courses, assessments,         │
│            community, certificates, billing, admin                   │
└───────┬───────────────┬───────────────┬───────────────┬──────────────┘
        │               │               │               │
┌───────▼──────┐ ┌──────▼──────┐ ┌──────▼──────┐ ┌──────▼──────────────┐
│ PostgreSQL   │ │ Educa IA    │ │ Ficheiros   │ │ Serviços externos   │
│ 43 tabelas   │ │ RAG + LLM   │ │ storage/    │ │ SMTP · SMS ·        │
│ Drizzle ORM  │ │ OCR local   │ │ uploads     │ │ Pagamentos · Web    │
└──────────────┘ └─────────────┘ └─────────────┘ └─────────────────────┘
```

## Separação modular

| Camada | Pasta | Responsabilidade |
|---|---|---|
| Frontend | `src/app`, `src/components` | Interface, acessibilidade, modo de baixo consumo |
| Backend | `src/server/handlers` | Regras de negócio por domínio |
| Base de dados | `src/db` | Esquema relacional, ligação, dados iniciais |
| Autenticação | `src/server/http.ts`, `src/server/handlers/auth.ts` | Sessões, cookies, CSRF, limitação |
| Inteligência artificial | `src/server/ai/provider.ts` | Interface de fornecedor (substituível) |
| Sistema RAG | `src/server/ai/rag.ts`, `prompts.ts` | Indexação, pesquisa híbrida, citações |
| Armazenamento | `src/server/services.ts` | Ficheiros privados servidos por rota autenticada |
| Processamento de imagens | `src/server/ai/rag.ts` | OCR local (Tesseract) e visão (fornecedor) |
| Voz | `src/components/Providers.tsx` | APIs do navegador |
| Pagamentos | `src/server/handlers/billing.ts` | Iniciação, webhook, subscrições |
| Notificações | `src/server/services.ts` | Internas e por e-mail |
| Administração | `src/server/handlers/admin.ts` | Gestão, auditoria, permissões |

## Modelo de dados (43 tabelas)

- **Utilizadores:** `users`, `sessions`, `verification_codes`, `outbox`, `profiles`
- **Currículo:** `grades`, `subjects`
- **Explicadores:** `tutor_applications`, `tutors`, `tutor_reviews`, `tutor_messages`
- **Cursos:** `courses`, `modules`, `lessons`, `enrollments`, `lesson_progress`
- **Biblioteca:** `library_items`, `material_requests`
- **Base de conhecimentos:** `knowledge_documents`, `document_pages`
- **Educa IA:** `ai_conversations`, `ai_messages`, `ai_memory`, `ai_usage_logs`, `ai_feedback`
- **Avaliação:** `exercises`, `exercise_attempts`, `assessments`, `assessment_questions`, `assessment_attempts`, `assessment_answers`
- **Comunidade:** `community_posts`, `community_comments`, `reports`, `user_blocks`
- **Certificados:** `certificates`
- **Financeiro:** `subscriptions`, `payments`, `payment_webhook_events`
- **Transversais:** `notifications`, `audit_logs`, `system_settings`, `uploads`

Relações por chaves estrangeiras com eliminação em cascata onde aplicável, índices em colunas de pesquisa e restrições de unicidade (e-mail, telefone, código de certificado, referência de pagamento, evento de webhook, matrícula por curso).

## Sistema RAG

1. **Ingestão:** o administrador carrega um PDF, texto ou imagem; o texto é extraído (unpdf), o OCR é aplicado a imagens (Tesseract, português), o conteúdo é dividido em secções com número de página e indexado.
2. **Aprovação:** nenhum documento entra na base activa sem aprovação administrativa (`status = approved`). O fundamento legal/licença é obrigatório.
3. **Recuperação:** pré-filtro por índice GIN (`tsvector`) no PostgreSQL, reclassificação BM25 e, quando existem embeddings, similaridade de cosseno. Filtros por classe e disciplina.
4. **Resposta:** as passagens recuperadas são apresentadas com citação normalizada («Segundo «Título», Autor, Editora, edição, página N»). Com modelo generativo, a resposta é gerada apenas com essas fontes e as páginas citadas são verificadas; páginas não confirmadas são marcadas.
5. **Sem modelo:** resposta extractiva com excertos verificados e aviso explícito.

## Segurança

- Palavras-passe com `scrypt` + sal aleatório; nunca em texto simples.
- Sessões com token aleatório, guardado como hash SHA-256; cookie `HttpOnly`, `SameSite=Lax`, `Secure` em HTTPS.
- Protecção CSRF: cabeçalho próprio + verificação de origem nas mutações.
- Limitação de pedidos por IP e por rota; bloqueio de conta após 5 tentativas falhadas.
- Controlo de acesso por rota (`auth`, `roles`) e por nível de administrador (`super`, `manager`, `moderator`, `content`).
- Ficheiros servidos apenas a utilizadores autorizados; sem acesso público directo.
- Pagamentos: assinatura HMAC verificada antes de qualquer processamento, idempotência por evento, validação do valor.
- Auditoria de todas as operações administrativas sensíveis.
- Validação de entrada com Zod em todas as rotas.
- Protecção de menores: nome público abreviado, bloqueio de partilha de contactos, monitorização de mensagens com explicadores, moderação e denúncias.

## Acessibilidade e desempenho

- Navegação por teclado, foco visível, ligação para saltar para o conteúdo, `aria-live` nas conversas e avisos.
- Tamanho de letra ajustável, contraste elevado e modo de baixo consumo de dados (persistem localmente e no perfil).
- Leitura em voz alta das respostas; reconhecimento de voz quando suportado.
- Interface móvel primeiro, sem dependências pesadas; gráficos em SVG; sem fontes externas.

## Limites actuais da arquitectura

- A limitação de pedidos é mantida em memória (por processo). Para várias instâncias, usar Redis.
- Não há fila de tarefas: o processamento de documentos é síncrono.
- Os ficheiros são guardados no disco local; para escalar horizontalmente, usar armazenamento de objectos.
