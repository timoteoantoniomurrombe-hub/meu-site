# EDUCA MOZ

**«Conhecimento ao teu alcance.»**

Plataforma educativa digital para os estudantes de Moçambique (1.ª à 12.ª classe, ensino técnico-profissional e superior), com o **Educa IA** — professor virtual baseado em documentos aprovados —, biblioteca digital, cursos, exames, exercícios, comunidade académica, centro de explicações, certificados, subscrições e pagamentos.

---

## 1. O que está implementado

| Módulo | Estado |
|---|---|
| Página inicial pública, termos, privacidade, regras, contactos, FAQ | Operacional |
| Registo por e-mail ou telemóvel, verificação por código, início de sessão, recuperação, sessões, bloqueio por tentativas | Operacional (envio real de e-mail/SMS depende de provedor) |
| Painel do estudante, progresso, notificações, conta | Operacional |
| Educa IA: chat, modos Rápido/Professor, RAG com citações, memória académica, anexos, voz (navegador), feedback | Operacional em modo de excertos verificados; geração depende de `OPENAI_API_KEY` |
| Base de conhecimentos: carregamento, extracção de PDF, OCR local, indexação, aprovação administrativa | Operacional |
| Biblioteca Digital e pedidos de materiais | Operacional |
| Cursos, módulos, lições, matrículas, progresso, certificado | Operacional |
| Exames, simulações com temporizador, correcção automática | Operacional |
| Sala de Exercícios com resoluções passo a passo | Operacional |
| Comunidade Académica: publicações, respostas, melhor explicação, denúncias, bloqueios, moderação | Operacional |
| Centro de Explicações: candidaturas, aprovação, avaliações, mensagens monitorizadas | Operacional |
| Certificados com código único, QR Code e verificação pública | Operacional |
| Subscrições (10/50/150 MT) e arquitectura de pagamentos M-Pesa/e-Mola/mKesh com webhook assinado | Estrutura operacional; confirmação real depende das credenciais dos provedores |
| Painel Administrativo Geral e painel do Educa IA, auditoria | Operacional |

Vê a lista detalhada de funcionalidades concluídas, pendentes e dependentes de integrações em **[docs/ESTADO.md](docs/ESTADO.md)**.

---

## 2. Requisitos

- Node.js 20 ou superior
- PostgreSQL 14 ou superior
- npm

---

## 3. Instalação e execução

```bash
# 1. Instalar dependências
npm install

# 2. Configurar variáveis de ambiente
cp .env.example .env   # ou criar .env com DATABASE_URL

# 3. Aplicar o esquema da base de dados
npx drizzle-kit push

# 4. Executar em desenvolvimento
npm run dev            # http://localhost:3000

# 5. Compilar e executar em produção
npm run build
npm run start
```

A base de dados é inicializada automaticamente no primeiro pedido: índice de pesquisa, classes, disciplinas e contas de demonstração. Se a base estiver vazia, o esquema também é aplicado automaticamente (rede de segurança; em produção usa `npx drizzle-kit push`).

### Variáveis de ambiente obrigatórias

| Variável | Descrição |
|---|---|
| `DATABASE_URL` | Ligação PostgreSQL (ex.: `postgresql://user:pass@host:5432/db`) |
| `EDUCA_STORAGE_DIR` | (Opcional) Pasta de armazenamento de ficheiros. Por omissão: `./storage` |
| `EDUCA_DEV_OUTBOX` | (Opcional) `false` desactiva a caixa de saída de desenvolvimento |

As variáveis das integrações externas estão descritas em **[docs/CONFIGURACAO.md](docs/CONFIGURACAO.md)**.

---

## 4. Contas de demonstração

Criadas automaticamente pelo seed e identificadas como tal em toda a interface:

| Perfil | E-mail | Palavra-passe |
|---|---|---|
| Estudante | `estudante.demo@educamoz.org` | `Demo@2026!` |
| Explicador | `explicador.demo@educamoz.org` | `Demo@2026!` |
| Administrador | `admin.demo@educamoz.org` | `Demo@2026!` |

Também é possível entrar directamente com os botões «Contas de demonstração» na página de início de sessão.

> Todo o conteúdo educativo do seed (fichas, cursos, exercícios, simulações, livros) é **original e de demonstração**. Não representa manuais oficiais, exames nacionais nem livros reais.

---

## 5. Testes

```bash
# Testes unitários (32 testes: criptografia, validação, correcção automática, RAG, citações)
npx tsx --test tests/*.test.ts

# Teste de fumo da API (58 verificações; requer o servidor em execução)
node scripts/smoke.mjs http://127.0.0.1:3000

# Diagnóstico da base de conhecimentos e OCR
npx tsx scripts/check-rag.ts
```

---

## 6. Publicação

1. Provisionar PostgreSQL gerido e definir `DATABASE_URL`.
2. Definir as variáveis das integrações (IA, e-mail, SMS, pagamentos) — ver `docs/CONFIGURACAO.md`.
3. Executar `npx drizzle-kit push` e `npm run build`.
4. Arrancar com `npm run start` atrás de HTTPS (Nginx, Caddy ou plataforma gerida). O cookie de sessão usa `Secure` automaticamente em HTTPS.
5. Configurar backups da base de dados (`pg_dump`) e da pasta `storage/`.
6. Registar o URL do webhook nos provedores de pagamento: `https://<domínio>/api/billing/webhook/{mpesa|emola|mkesh}`.
7. Verificar `/api/health`.

---

## 7. Estrutura do projecto

```
src/
  app/                 Páginas (App Router) e API
    api/[...slug]/     Ponto de entrada único da API
    admin/             Painel administrativo
  components/          Componentes de interface partilhados
  db/                  Esquema Drizzle, ligação e seed
  lib/                 Constantes, validação, criptografia, formatação
  server/
    handlers/          Handlers da API por domínio
    ai/                Fornecedores de IA, RAG e prompts
tests/                 Testes unitários
scripts/               Teste de fumo e diagnóstico
docs/                  Documentação técnica
```

Documentação adicional: [Arquitectura](docs/ARQUITECTURA.md) · [Configuração de integrações](docs/CONFIGURACAO.md) · [Estado das funcionalidades](docs/ESTADO.md)
