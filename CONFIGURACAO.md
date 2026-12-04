# Configuração das integrações externas

Nenhuma integração externa é simulada. Enquanto as credenciais não estiverem configuradas, a plataforma funciona com as limitações descritas abaixo e informa o utilizador de forma explícita.

As credenciais são lidas apenas no servidor (`process.env`) e nunca são enviadas para o navegador.

---

## 1. Modelo de linguagem — Educa IA

| Variável | Obrigatória | Descrição |
|---|---|---|
| `AI_PROVIDER` | Não | `openai` (omissão) ou `none` para desactivar |
| `OPENAI_API_KEY` | Sim | Chave da API |
| `OPENAI_BASE_URL` | Não | URL base (omissão: `https://api.openai.com/v1`) — permite usar gateways, Azure ou modelos locais compatíveis |
| `OPENAI_MODEL` | Não | Modelo de chat (omissão: `gpt-4o-mini`) |
| `OPENAI_EMBEDDING_MODEL` | Não | Modelo de embeddings (omissão: `text-embedding-3-small`) |
| `OPENAI_VISION_MODEL` | Não | Modelo com visão (omissão: o modelo de chat) |
| `OPENAI_IMAGE_MODEL` | Não | Modelo de geração de imagens (omissão: `dall-e-3`) |
| `AI_EMBEDDINGS` | Não | `false` desactiva o cálculo de embeddings |
| `AI_COST_INPUT_PER_1M` / `AI_COST_OUTPUT_PER_1M` | Não | Preços por milhão de tokens para a estimativa de custos |

**Sem chave:** o Educa IA responde apenas com excertos verificados dos documentos aprovados, com citação exacta, e mostra o aviso «Explicação complementar da IA: Indisponível».

**Com chave:** gera explicações adaptadas à classe, com verificação automática das páginas citadas (páginas não confirmadas são marcadas).

Para trocar de fornecedor, basta implementar a interface `AIProvider` em `src/server/ai/provider.ts` e alterar a fábrica `getAIProvider()`.

---

## 2. Pesquisa na Internet

| Variável | Descrição |
|---|---|
| `WEB_SEARCH_PROVIDER` | `tavily` (omissão) ou `none` |
| `TAVILY_API_KEY` | Chave da API Tavily |

A pesquisa restringe-se a domínios de universidades, instituições de ensino, organismos oficiais e bibliotecas digitais (lista em `src/server/ai/provider.ts`). As fontes externas são sempre identificadas e separadas dos manuais.

---

## 3. E-mail (verificação, recuperação, notificações)

| Variável | Descrição |
|---|---|
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Ligação SMTP |
| `CONTACT_EMAIL` | Destino das mensagens do formulário de contacto |

**Sem SMTP:** as mensagens ficam registadas na caixa de saída interna e o código de verificação é apresentado na interface em modo de desenvolvimento (para o administrador desactivar, definir `EDUCA_DEV_OUTBOX=false`). A caixa de saída está disponível em **Administração → Configurações → Caixa de saída**.

---

## 4. SMS (verificação por telemóvel)

| Variável | Descrição |
|---|---|
| `SMS_PROVIDER` | Identificador do provedor (informativo) |
| `SMS_API_BASE_URL` | URL do endpoint de envio |
| `SMS_API_KEY` | Chave da API (enviada em `Authorization: Bearer`) |
| `SMS_SENDER` | Nome do remetente |

O adaptador envia `POST { to, message, sender }`. **O formato exacto deve ser confirmado com o fornecedor de SMS** e ajustado em `sendSms()` (`src/server/services.ts`).

---

## 5. Pagamentos (M-Pesa, e-Mola, mKesh)

Para cada provedor `X` ∈ {`MPESA`, `EMOLA`, `MKESH`}:

| Variável | Descrição |
|---|---|
| `X_API_BASE_URL` | URL base da API oficial do provedor |
| `X_API_KEY` | Credencial de acesso |
| `X_WEBHOOK_SECRET` | Segredo para validar a assinatura HMAC-SHA256 dos webhooks |

**Fluxo:**
1. `POST /api/billing/payments` cria uma transacção com referência única e estado `pendente` e envia o pedido ao provedor (`POST {X_API_BASE_URL}/payments` com `reference`, `amount`, `currency`, `phone`, `callback_url`).
2. O provedor confirma através de `POST /api/billing/webhook/{provider}` com o cabeçalho `x-signature` (HMAC-SHA256 do corpo).
3. O servidor verifica a assinatura, protege contra repetição (tabela `payment_webhook_events`), valida o valor e só então activa a subscrição.

> **Importante:** o adaptador de iniciação é genérico. Antes de entrar em produção, o endpoint, os cabeçalhos de autenticação e o formato do payload têm de ser validados contra a documentação oficial de cada provedor (M-Pesa Moçambique, e-Mola, mKesh) e ajustados em `src/server/handlers/billing.ts`. O mesmo se aplica ao nome do cabeçalho de assinatura do webhook.

**Sem credenciais:** o pagamento fica pendente, nada é activado e o utilizador vê exactamente o que falta configurar.

**Levantamentos:** não implementados. Só devem ser adicionados se o provedor disponibilizar esse serviço.

---

## 6. OCR

O OCR local usa Tesseract com o modelo de português incluído em `public/tessdata/por.traineddata.gz` — não precisa de credenciais.

| Variável | Descrição |
|---|---|
| `OCR_LANGUAGE` | Língua do OCR (omissão: `por`) |

Limitações: o OCR aplica-se a imagens (PNG/JPG). PDFs sem camada de texto são marcados como «pendente de OCR»; para os processar, digitalize as páginas como imagem. O servidor não rasteriza PDFs.

---

## 7. Voz

O reconhecimento e a síntese de voz usam as APIs do navegador (`SpeechRecognition` e `speechSynthesis`), sem custos nem credenciais. A disponibilidade depende do navegador e do sistema do utilizador; quando não são suportadas, os botões ficam desactivados com explicação.

---

## 8. Armazenamento e backups

| Variável | Descrição |
|---|---|
| `EDUCA_STORAGE_DIR` | Pasta dos ficheiros (omissão: `./storage`) |

Backups recomendados (não automatizados na aplicação):

```bash
pg_dump "$DATABASE_URL" > backup-$(date +%F).sql
tar -czf storage-$(date +%F).tar.gz storage/
```
