# Componentes

## Decisões de base (`application-design-plan.md`)

| Decisão | Escolha |
|---|---|
| Módulos do backend | 6 módulos por domínio: `registration`, `consent`, `account`, `kyc`, `auth`, `notification` |
| Estrutura interna | Hexagonal (ports and adapters). O domínio não depende de Express, banco nem SDKs. |
| Comunicação entre módulos | Chamadas síncronas à interface pública do módulo e outbox transacional para eventos |
| Rotinas em segundo plano | Worker ECS separado, com a mesma imagem e outro comando, 2 tasks e deploy blue/green sem tráfego |
| Dados antes da conta | Rascunho no backend. O token fica no armazenamento seguro do aparelho, e a pessoa pode recomeçar quando quiser. |
| Estado no app | TanStack Query para dados do servidor e estado local do React para formulários |

## Visão geral

O sistema tem dois processos backend, que usam a mesma imagem e o mesmo código:

- **API** (`api`): serviço ECS atrás do ALB, que expõe a REST `/v1`. Tem de 2 a 4 tasks e deploy blue/green.
- **Worker** (`worker`): serviço ECS sem tráfego, que executa as rotinas em segundo plano. Tem 2 tasks e deploy blue/green sem tráfego.

Cada módulo de domínio tem três camadas:
- **domain:** entidades, regras e erros, em TypeScript puro.
- **application:** casos de uso, que dependem só de ports.
- **adapters:** HTTP (rotas Express), persistência (PostgreSQL) e integrações (Didit, Cognito, Expo).

---

## Módulos do backend

### C1. `registration`, rascunho do cadastro

- **Propósito:** coletar e validar os dados antes de a conta existir.
- **Responsabilidades:**
  - criar, ler, atualizar e descartar o rascunho (CAD-01, CAD-03, CAD-05)
  - validar CPF e idade mínima de 18 anos (FR-01)
  - consultar se o CPF já tem conta, pelo port do `account` (CAD-02)
  - gerar e conferir o código do celular, com envio simulado no workshop (CAD-04)
  - expirar e apagar rascunhos (executado pelo worker)
- **Interface pública:** casos de uso de rascunho e `getCompletedDraft(draftId)`, usado na criação da conta.
- **Ports de saída:** `DraftRepository`, `PhoneCodeSender`, `AccountLookup`, `Clock`, `TokenGenerator`.
- **Segurança:**
  - O token do rascunho é guardado como hash.
  - O código do celular é guardado como hash e comparado em tempo constante.
  - Há rate limiting por CPF, por celular e por origem.

### C2. `consent`, termos e prova do aceite

- **Propósito:** servir os documentos versionados e guardar a prova imutável dos aceites.
- **Responsabilidades:**
  - listar as versões vigentes dos Termos de uso e da Política de privacidade, com o texto (CRED-02)
  - gravar os registros de aceite com hash SHA-256 do documento e hash do registro, só de inserção (CRED-03)
  - verificar uma prova de aceite (CRED-03)
- **Interface pública:** `getCurrentDocuments()`, `recordAcceptances(tx, accountId, acceptances)`, `verifyAcceptance(id)`.
- **Ports de saída:** `DocumentCatalog`, `ConsentRepository` (só inserção), `Hasher`.
- **Nota de design:** o aceite acontece antes de a conta existir. O app envia as versões aceitas e o horário do aceite junto com a criação da conta, e o registro imutável é gravado nessa mesma transação. Assim não há registro de aceite sem conta nem alteração posterior.

### C3. `account`, conta, status e histórico

- **Propósito:** ser a fonte da verdade do status da conta.
- **Responsabilidades:**
  - criar a conta a partir do rascunho completo (CRED-04)
  - aplicar transições na máquina de estados `AGUARDANDO_VALIDACAO`, `EM_ANALISE`, `APROVADA` e `NEGADA` (KYC-03, KYC-06)
  - gravar o histórico de status, só de inserção (KYC-07)
  - controlar as novas tentativas após uma negação: prazo e limite de 3 (KYC-08)
  - publicar o evento `AccountStatusChanged` no outbox
  - informar o status e o próximo passo da pessoa (KYC-05, AUT-01, AUT-04)
- **Interface pública:** `createAccount`, `applyKycDecision`, `getMyAccount`, `requestKycRetry`, `existsByCpf`.
- **Ports de saída:** `AccountRepository`, `StatusHistoryRepository` (só inserção), `OutboxWriter`, `Clock`.

### C4. `kyc`, validação de identidade

- **Propósito:** integrar com a Didit e transformar as decisões dela em transições de status.
- **Responsabilidades:**
  - criar a sessão na Didit e devolver só o `session_token` (KYC-01)
  - registrar que o fluxo do SDK terminou no app (KYC-02)
  - validar e processar webhooks: HMAC `X-Signature-V2`, janela de 300 segundos e idempotência (KYC-03)
  - consultar a Didit para sessões paradas (KYC-04, executado pelo worker)
  - aplicar o mock pelo último dígito do CPF quando o sinalizador estiver ativo (KYC-03, KYC-06, KYC-08)
- **Interface pública:** `startSession`, `markSdkFinished`, `handleWebhook`, `reconcileStaleSessions`, `resolveMockReviews`.
- **Ports de saída:**
  - `KycProvider`, que tem um adapter Didit e um adapter de mock
  - `KycSessionRepository`
  - `ProcessedEventRepository`
  - `WebhookVerifier`
  - `AccountStatusPort`, que é a interface do `account`
- **Segurança:** a verificação do webhook fica isolada neste módulo. A API key e o segredo do webhook vêm do Secrets Manager.

### C5. `auth`, autenticação e acesso

- **Propósito:** autenticar com CPF e senha pelo Cognito, proteger o login e validar os tokens.
- **Responsabilidades:**
  - fazer login, renovar sessão e fazer logout (AUT-01, AUT-02, AUT-03)
  - aplicar o bloqueio progressivo por CPF, de 15 minutos até 24 horas, com reset ao entrar (AUT-05)
  - criar o usuário no Cognito durante a criação da conta (CRED-04)
  - fornecer o middleware que valida o JWT em toda rota autenticada (SECURITY-08)
- **Interface pública:** `login`, `refresh`, `logout`, `createIdentity`, `deleteIdentity` (compensação), `authenticate` (middleware).
- **Ports de saída:** `IdentityProvider` (adapter Cognito), `LockoutRepository`, `Clock`.
- **Segurança:** toda a lógica de credenciais fica isolada neste módulo (SECURITY-11). Senhas e tokens não aparecem em log.

### C6. `notification`, push

- **Propósito:** registrar tokens de push e avisar a pessoa de mudanças de status.
- **Responsabilidades:**
  - registrar e atualizar o token Expo do aparelho (NOT-01)
  - consumir o evento `AccountStatusChanged` saindo de `EM_ANALISE` e enviar o push sem dados pessoais (NOT-02)
- **Interface pública:** `registerPushToken`, `handleAccountStatusChanged` (consumidor do outbox).
- **Ports de saída:** `PushTokenRepository`, `PushSender` (adapter Expo).

---

## Componentes de plataforma (compartilhados)

| ID | Componente | Responsabilidade |
|---|---|---|
| P1 | `http` | App Express, ID de correlação, rate limiting, validação por schema (zod), limite de tamanho do corpo, tratador global de erros em RFC 9457 e health checks simples e profundo |
| P2 | `config` | Leitura de SSM e Secrets Manager, sinalizadores por ambiente e **trava de produção**: o processo não inicia se um mock estiver ativo em produção (NFR-SEC-12) |
| P3 | `db` | Pool do PostgreSQL com TLS, transações, migrações compatíveis com a versão anterior e timeouts |
| P4 | `outbox` | `OutboxWriter`, que grava o evento na mesma transação, e `OutboxDispatcher`, que entrega os eventos no worker com retentativa |
| P5 | `jobs` | Agendador do worker e trava distribuída no banco, para que cada rotina rode em uma task por vez entre as 2 tasks do worker |
| P6 | `resilience` | Timeout, retentativa com backoff e circuit breaker para Didit, Cognito e Expo (RESILIENCY-10) |
| P7 | `observability` | Logger estruturado sem dados pessoais (CPF mascarado), métricas e eventos de segurança para alarmes (SECURITY-03, SECURITY-14) |

---

## Processos

| Processo | Contém | Rotinas e entradas |
|---|---|---|
| API | P1 a P7 e as rotas HTTP dos 6 módulos | Requisições do app e webhook da Didit |
| Worker | P2 a P7 e os casos de uso de segundo plano | `OutboxDispatcher`, `KycReconciliationJob` (a cada 30 s nos testes, a cada 5 min em produção), `MockReviewResolverJob` (1 min, só com mock ativo), `DraftCleanupJob` |

---

## App mobile (Expo)

| ID | Componente | Responsabilidade |
|---|---|---|
| M1 | Telas de cadastro (`app/onboarding/*`) | Dados pessoais, endereço, celular, senha, aceites, continuar ou recomeçar |
| M2 | Telas de KYC (`app/kyc/*`) | Iniciar validação, aguardando resultado |
| M3 | Telas de status | Em análise, negada (com data para nova tentativa), negação definitiva |
| M4 | Telas de acesso (`app/auth/*`) | Login, bloqueio com horário de liberação, tela inicial |
| M5 | `api-client` | Chamadas à `/v1`, leitura de problem+json, renovação automática do access token |
| M6 | `secure-store` | Tokens de sessão e token do rascunho no armazenamento seguro |
| M7 | `didit-adapter` | Envolve `@didit-protocol/sdk-react-native` (`startVerification(sessionToken)`) |
| M8 | `push` | Permissão, obtenção e atualização do token Expo |
| M9 | `queries` | Hooks do TanStack Query (status da conta, documentos vigentes) |
| M10 | `validation` | Validação de CPF, idade e formatos no app, com as mesmas regras do backend |

---

## Sistemas externos

| Sistema | Uso |
|---|---|
| Amazon Cognito | Usuários, senha e tokens (15 min e 7 dias) |
| Didit | Sessão, SDK nativo, webhook e API de consulta |
| Expo Push | Envio de push para APNs e FCM |
| Amazon RDS PostgreSQL | Dados de rascunhos, contas, aceites, histórico, bloqueio, outbox e eventos processados |
| AWS Secrets Manager e SSM | Segredos e configuração por ambiente |
| Amazon CloudWatch | Logs, métricas e alarmes |

---

## Criticidade (RESILIENCY-01)

| Componente | Criticidade | Impacto da indisponibilidade | Depende de | Dependem dele |
|---|---|---|---|---|
| API (ECS) | Crítica | Ninguém se cadastra, entra ou vê o status | RDS, Cognito, Didit, Secrets Manager | App |
| RDS PostgreSQL | Crítica | API e worker param, e as provas e o histórico ficam inacessíveis | — | API, worker |
| Cognito | Crítica | Nenhum login e nenhuma criação de conta | — | `auth` |
| Didit (externo) | Crítica | Validação de identidade parada. O cadastro até a criação da conta continua funcionando. | — | `kyc`, app (SDK) |
| Worker (ECS) | Alta | Resultados por consulta periódica, saída do mock e push atrasam, mas a API continua funcionando | RDS, Didit, Expo | — |
| Expo Push (externo) | Média | O push não chega, mas o status continua correto e aparece ao abrir o app | — | `notification` |
| CloudWatch | Média | Perda de visibilidade e de alarmes, sem impacto direto para a pessoa | — | Operação (P4) |
| Secrets Manager e SSM | Alta | Novas tasks não iniciam, mas as que já rodam continuam com a configuração carregada | — | API, worker |
