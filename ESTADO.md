# Estado das funcionalidades

Documento de verificação: distingue o que está **operacional**, o que está **pendente** e o que **depende de integrações externas**.

---

## 1. Funcionalidades operacionais

### Identidade e páginas públicas
- [x] Página inicial com todas as secções pedidas (cabeçalho, Educa IA, serviços, biblioteca, cursos, exames, explicações, planos, FAQ, contactos, rodapé)
- [x] Termos e condições, política de privacidade, regras da comunidade, contactos (formulário ligado à caixa de saída)
- [x] Logótipo (globo + livro aberto), lema e cores institucionais em todas as páginas
- [x] Verificação pública de certificados (formulário e página por código)

### Autenticação e conta
- [x] Registo por e-mail e por telemóvel com código de confirmação
- [x] Início de sessão, encerramento de sessão, recuperação de palavra-passe
- [x] Gestão de sessões (listar, encerrar, encerrar as outras)
- [x] Protecção contra tentativas abusivas (limite por IP + bloqueio temporário da conta)
- [x] Perfil completo (nome, faixa etária, província, distrito, escola, nível, classe/curso, interesses)
- [x] Exportação de dados e eliminação da conta
- [x] Protecção de menores (nome público abreviado, e-mail do encarregado de educação)

### Painel do estudante
- [x] Saudação, resumo da actividade, cursos em andamento, últimas actividades, resultados recentes
- [x] Recomendações de aprendizagem baseadas nos dados do estudante
- [x] Estado da subscrição e acesso rápido ao Educa IA

### Educa IA
- [x] Interface de conversação completa (histórico, anexos, microfone, selectores de classe/disciplina/modo/idioma, copiar, guardar, ouvir)
- [x] Modo Resposta Rápida e Modo Professor
- [x] RAG sobre documentos aprovados, com citação de título, autor, editora, edição e página
- [x] Separação visual: informação dos manuais / explicação da IA / fontes externas / fontes consultadas
- [x] Verificação das páginas citadas nas respostas geradas
- [x] Memória académica individual (continuar «a matéria de ontem», consultar, apagar)
- [x] Processamento de PDF, extracção de texto, OCR local para imagens, divisão em secções e indexação
- [x] Aprovação administrativa obrigatória antes da publicação na base de conhecimentos
- [x] Feedback do utilizador sobre as respostas
- [x] Idiomas: Português e Inglês validados; Xichangana e Xitswa assinalados como não validados
- [x] Acessibilidade: tamanho da letra, contraste, leitura em voz alta
- [x] Modo de baixo consumo de dados

### Biblioteca, cursos, exames, exercícios
- [x] Biblioteca com pesquisa e filtros, descarga de documentos autorizados, pedidos de materiais e histórico
- [x] Cursos com módulos, lições, matrícula, progresso e certificado automático na conclusão
- [x] Centro de Exames com pesquisa por classe, disciplina e ano; simulações com temporizador; correcção automática
- [x] Separação entre provas oficiais e simulações/testes
- [x] Sala de Exercícios com verificação de respostas e resoluções passo a passo
- [x] Bloqueio de publicação de cursos com lições geradas por IA por rever

### Comunidade e explicações
- [x] Publicações, respostas, melhor explicação, anexos, filtros, denúncia, bloqueio, moderação
- [x] Bloqueio automático de partilha de contactos pessoais
- [x] Candidaturas a explicador, aprovação administrativa, avaliações, mensagens privadas monitorizadas
- [x] Modelo de voluntariado sem remuneração

### Certificados, progresso, notificações
- [x] Emissão por conclusão de curso, avaliação com aproveitamento e emissão manual
- [x] Código único, QR Code, página pública de verificação, partilha e impressão/guardar como PDF
- [x] Aviso de que não equivalem a diplomas oficiais
- [x] Progresso com gráficos, evolução por disciplina, metas e histórico
- [x] Notificações internas e por e-mail, com preferências para as não essenciais

### Subscrições e pagamentos
- [x] Planos Diário (10 MT/24 h), Semanal (50 MT/7 dias) e Mensal (150 MT/30 dias)
- [x] Sem renovação automática; expiração automática com notificação e bloqueio das funcionalidades exclusivas
- [x] Registo de transacções, referências únicas, histórico e estados
- [x] Webhook com verificação de assinatura HMAC, protecção contra repetição e validação do valor
- [x] Confirmação manual auditada (com referência do extracto do provedor)
- [x] Relatórios financeiros por provedor e estado

### Administração
- [x] Visão geral com estatísticas e estado das integrações
- [x] Gestão de utilizadores, permissões por nível, concessão auditada de acesso
- [x] Gestão de documentos, aprovações, páginas reconhecidas, OCR
- [x] Gestão de cursos, módulos, lições, exercícios, avaliações, biblioteca e pedidos
- [x] Gestão de explicadores, candidaturas, avaliações e mensagens sinalizadas
- [x] Moderação de denúncias e publicações
- [x] Painel do Educa IA: documentos, fontes, idiomas, configurações, estatísticas, custos, qualidade, erros e estado dos serviços
- [x] Auditoria de todas as operações sensíveis
- [x] Emissão e revogação de certificados

---

## 2. Funcionalidades dependentes de integrações externas

| Funcionalidade | Fornecedor necessário | Estado sem configuração |
|---|---|---|
| Explicações geradas pelo Educa IA | `OPENAI_API_KEY` (+ modelo) | Mostra apenas excertos verificados e avisa |
| Pesquisa semântica por embeddings | `OPENAI_API_KEY` | Pesquisa lexical BM25 (funcional) |
| Análise de imagens (visão computacional) | `OPENAI_API_KEY` + modelo com visão | A imagem é anexada mas não interpretada; o utilizador é informado |
| Geração de imagens educativas | `OPENAI_API_KEY` + `OPENAI_IMAGE_MODEL` | Mensagem clara de indisponibilidade |
| Pesquisa na Internet | `TAVILY_API_KEY` | Opção desactivada com indicação |
| Envio de e-mail | SMTP | Caixa de saída interna; códigos visíveis em modo de desenvolvimento |
| Envio de SMS | Provedor de SMS | Caixa de saída interna; códigos visíveis em modo de desenvolvimento |
| Confirmação automática de pagamentos | Credenciais M-Pesa / e-Mola / mKesh | Pagamentos ficam pendentes; nada é activado |

---

## 3. Funcionalidades pendentes ou não implementadas

- **Levantamentos (payouts):** não implementados. Só devem ser adicionados se o provedor o disponibilizar.
- **Rasterização de PDFs digitalizados para OCR:** o OCR funciona em imagens; PDFs sem camada de texto ficam marcados como pendentes.
- **Voz no servidor:** reconhecimento e síntese usam as APIs do navegador; não há serviço próprio de voz.
- **Vídeos educativos e legendas:** não há alojamento de vídeo.
- **Portal do encarregado de educação:** existe o campo de e-mail e consentimento, mas não uma área dedicada.
- **Backups automáticos e monitorização externa:** não automatizados; procedimento documentado.
- **Limitação de pedidos distribuída:** em memória (por processo).
- **Testes de navegador (E2E):** existem testes unitários e de fumo da API; não há testes automatizados de interface.
- **Validação linguística de Xichangana e Xitswa:** os idiomas estão preparados mas marcados como não validados.
- **Exames oficiais:** nenhum publicado; a administração tem de carregar provas e matrizes verificadas.

---

## 4. Dados de demonstração

Todos os dados criados pelo seed estão identificados como demonstração na interface e na base de dados (`is_demo = true`): contas, fichas, cursos, exercícios, simulações, materiais de biblioteca, publicações, candidatura e subscrição. Não representam manuais oficiais, exames reais, livros existentes nem pagamentos.
