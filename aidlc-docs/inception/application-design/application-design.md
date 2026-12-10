# Application Design (consolidado)

Este documento junta os quatro artefatos do Application Design. As fontes individuais ficam na mesma pasta e prevalecem em caso de divergência.


## Conformidade das extensões nesta etapa

| Regra | Situação | Como foi atendida |
|---|---|---|
| SECURITY-08 | Conforme | Rotas autenticadas por JWT validado no servidor, conta vinda do token (sem IDOR) e webhook autenticado por HMAC |
| SECURITY-11 | Conforme | `auth`, a verificação de webhook no `kyc` e a integridade dos aceites no `consent` ficam isoladas. Rate limiting nas rotas públicas. Casos de abuso nas histórias. |
| SECURITY-13 | Conforme | Aceites e histórico só de inserção, e transições auditáveis com origem |
| SECURITY-15 | Conforme | Tratador global de erros (P1), compensação no Cognito (S1) e falha fechada na verificação do webhook |
| SECURITY-03, 05, 12, 14 | Conforme no design | P1 (validação, limite de corpo), P7 (logs sem dados pessoais, eventos de segurança) e S4 (bloqueio). O detalhe fica no NFR Design. |
| SECURITY-01, 02, 04, 06, 07, 09, 10 | N/A nesta etapa | Infraestrutura, rede, cadeia de suprimentos e hardening ficam no Infrastructure Design e no NFR Design. A SECURITY-04 é N/A porque a API não serve HTML. |
| RESILIENCY-01 | Conforme | Tabela de criticidade com impacto e dependências em `components.md` |
| RESILIENCY-06 | Conforme no design | `/health` e `/health/deep` (P1) |
| RESILIENCY-10 | Conforme no design | P6 (timeout, retentativa, circuit breaker), degradação do push via outbox e worker |
| RESILIENCY-08, 09 | Conforme no design | API com 2 a 4 tasks em 2 zonas, worker com 2 tasks e trava no banco |
| Demais RESILIENCY | N/A nesta etapa | Ficam para o NFR Design e o Infrastructure Design |
| PBT-01 a PBT-10 | N/A nesta etapa | A identificação de propriedades acontece no Functional Design. A arquitetura hexagonal deixa o domínio puro e testável por propriedades. |


---

## Componentes

### Decisões de base (`application-design-plan.md`)

| Decisão | Escolha |
|---|---|
| Módulos do backend | 6 módulos por domínio: `registration`, `consent`, `account`, `kyc`, `auth`, `notification` |
| Estrutura interna | Hexagonal (ports and adapters). O domínio não depende de Express, banco nem SDKs. |
| Comunicação entre módulos | Chamadas síncronas à interface pública do módulo e outbox transacional para eventos |
| Rotinas em segundo plano | Worker ECS separado, com a mesma imagem e outro comando, 2 tasks e deploy blue/green sem tráfego |
| Dados antes da conta | Rascunho no backend. O token fica no armazenamento seguro do aparelho, e a pessoa pode recomeçar quando quiser. |
| Estado no app | TanStack Query para dados do servidor e estado local do React para formulários |

### Visão geral

O sistema tem dois processos backend, que usam a mesma imagem e o mesmo código:

- **API** (`api`): serviço ECS atrás do ALB, que expõe a REST `/v1`. Tem de 2 a 4 tasks e deploy blue/green.
- **Worker** (`worker`): serviço ECS sem tráfego, que executa as rotinas em segundo plano. Tem 2 tasks e deploy blue/green sem tráfego.

Cada módulo de domínio tem três camadas:
- **domain:** entidades, regras e erros, em TypeScript puro.
- **application:** casos de uso, que dependem só de ports.
- **adapters:** HTTP (rotas Express), persistência (PostgreSQL) e integrações (Didit, Cognito, Expo).

---

### Módulos do backend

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

### Componentes de plataforma (compartilhados)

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

### Processos

| Processo | Contém | Rotinas e entradas |
|---|---|---|
| API | P1 a P7 e as rotas HTTP dos 6 módulos | Requisições do app e webhook da Didit |
| Worker | P2 a P7 e os casos de uso de segundo plano | `OutboxDispatcher`, `KycReconciliationJob` (a cada 30 s nos testes, a cada 5 min em produção), `MockReviewResolverJob` (1 min, só com mock ativo), `DraftCleanupJob` |

---

### App mobile (Expo)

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

### Sistemas externos

| Sistema | Uso |
|---|---|
| Amazon Cognito | Usuários, senha e tokens (15 min e 7 dias) |
| Didit | Sessão, SDK nativo, webhook e API de consulta |
| Expo Push | Envio de push para APNs e FCM |
| Amazon RDS PostgreSQL | Dados de rascunhos, contas, aceites, histórico, bloqueio, outbox e eventos processados |
| AWS Secrets Manager e SSM | Segredos e configuração por ambiente |
| Amazon CloudWatch | Logs, métricas e alarmes |

---

### Criticidade (RESILIENCY-01)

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


---

## Métodos dos componentes

Assinaturas em TypeScript, só no nível de interface. As regras de negócio detalhadas, as validações e os valores marcados como `[definir no Functional Design]` ficam para o Functional Design.

Tipos comuns:

```ts
type AccountId = string;
type DraftId = string;
type Cpf = string;                 // 11 dígitos, sem máscara
type IsoDateTime = string;         // ISO 8601 UTC
type AccountStatus = 'AGUARDANDO_VALIDACAO' | 'EM_ANALISE' | 'APROVADA' | 'NEGADA';
type StatusOrigin = 'cadastro' | 'webhook' | 'consulta_periodica' | 'mock' | 'nova_tentativa';
type DocumentType = 'TERMS_OF_USE' | 'PRIVACY_POLICY';
type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };
```

---

### C1. `registration`

```ts
interface RegistrationUseCases {
  startDraft(): Promise<{ draftToken: string; expiresAt: IsoDateTime }>;
  getDraft(draftToken: string): Promise<Result<DraftView, 'NOT_FOUND' | 'EXPIRED'>>;
  savePersonalData(draftToken: string, data: PersonalDataInput): Promise<Result<DraftView, 'INVALID' | 'UNDERAGE' | 'CPF_ALREADY_REGISTERED'>>;
  saveAddress(draftToken: string, address: AddressInput): Promise<Result<DraftView, 'INVALID'>>;
  requestPhoneCode(draftToken: string, phone: string): Promise<Result<{ resendAvailableAt: IsoDateTime }, 'RATE_LIMITED' | 'INVALID'>>;
  verifyPhoneCode(draftToken: string, code: string): Promise<Result<DraftView, 'WRONG_CODE' | 'EXPIRED' | 'TOO_MANY_ATTEMPTS'>>;
  discardDraft(draftToken: string): Promise<void>;                  // CAD-05 "Recomeçar cadastro"
  getCompletedDraft(draftToken: string): Promise<Result<CompletedDraft, 'INCOMPLETE' | 'NOT_FOUND'>>;
  deleteExpiredDrafts(now: IsoDateTime): Promise<{ deleted: number }>; // worker
}

interface PersonalDataInput { fullName: string; cpf: Cpf; birthDate: string; email: string; monthlyIncome: number }
interface AddressInput { cep: string; street: string; number: string; complement?: string; district: string; city: string; uf: string }
interface DraftView { step: 'PERSONAL_DATA' | 'ADDRESS' | 'PHONE' | 'PASSWORD'; personalData?: PersonalDataInput; address?: AddressInput; phoneVerified: boolean; expiresAt: IsoDateTime }

// Ports
interface DraftRepository { create(d: NewDraft): Promise<DraftId>; findByTokenHash(h: string): Promise<Draft | null>; update(d: Draft): Promise<void>; delete(id: DraftId): Promise<void>; deleteExpired(now: IsoDateTime): Promise<number> }
interface PhoneCodeSender { send(phone: string, code: string): Promise<void> }  // adapters: simulado (workshop), SMS (futuro)
interface AccountLookup { existsByCpf(cpf: Cpf): Promise<boolean> }
```

### C2. `consent`

```ts
interface ConsentUseCases {
  getCurrentDocuments(): Promise<Array<{ type: DocumentType; version: string; content: string }>>;
  recordAcceptances(tx: Transaction, accountId: AccountId, acceptances: AcceptanceInput[]): Promise<ConsentRecord[]>;
  verifyAcceptance(consentId: string): Promise<{ documentHashMatches: boolean; recordHashMatches: boolean }>;
}

interface AcceptanceInput { documentType: DocumentType; documentVersion: string; acceptedAt: IsoDateTime }
interface ConsentRecord { id: string; accountId: AccountId; documentType: DocumentType; documentVersion: string; documentHash: string; recordHash: string; acceptedAt: IsoDateTime }

// Ports
interface DocumentCatalog { getContent(type: DocumentType, version: string): Promise<string | null>; getCurrent(): Promise<Array<{ type: DocumentType; version: string }>> }
interface ConsentRepository { insert(tx: Transaction, r: ConsentRecord): Promise<void>; findById(id: string): Promise<ConsentRecord | null> } // sem update/delete
interface Hasher { sha256Hex(content: string): string }
```

### C3. `account`

```ts
interface AccountUseCases {
  createAccount(tx: Transaction, input: { draft: CompletedDraft; identityId: string }): Promise<AccountId>;
  applyKycDecision(input: { accountId: AccountId; decision: 'APPROVED' | 'IN_REVIEW' | 'DECLINED'; origin: StatusOrigin; eventId?: string }): Promise<Result<AccountStatus, 'INVALID_TRANSITION'>>;
  getMyAccount(accountId: AccountId): Promise<{ status: AccountStatus; nextStep: NextStep; retryAvailableAt?: IsoDateTime; retriesLeft: number }>;
  requestKycRetry(accountId: AccountId): Promise<Result<void, 'TOO_EARLY' | 'LIMIT_REACHED' | 'NOT_DECLINED'>>;
  existsByCpf(cpf: Cpf): Promise<boolean>;
  findIdByCpf(cpf: Cpf): Promise<AccountId | null>;
}

type NextStep = 'START_KYC' | 'WAIT_RESULT' | 'IN_REVIEW' | 'HOME' | 'DECLINED_RETRY_LATER' | 'DECLINED_FINAL';

// Ports
interface AccountRepository { insert(tx: Transaction, a: NewAccount): Promise<AccountId>; findById(id: AccountId): Promise<Account | null>; updateStatus(tx: Transaction, id: AccountId, s: AccountStatus): Promise<void> }
interface StatusHistoryRepository { insert(tx: Transaction, e: StatusHistoryEntry): Promise<void> } // sem update/delete
interface OutboxWriter { add(tx: Transaction, event: { type: 'AccountStatusChanged'; payload: { accountId: AccountId; from: AccountStatus; to: AccountStatus } }): Promise<void> }
```

### C4. `kyc`

```ts
interface KycUseCases {
  startSession(accountId: AccountId): Promise<Result<{ sessionToken: string }, 'NOT_ALLOWED' | 'PROVIDER_UNAVAILABLE'>>;
  markSdkFinished(accountId: AccountId): Promise<void>;
  handleWebhook(input: { rawBody: Buffer; headers: Record<string, string> }): Promise<Result<void, 'INVALID_SIGNATURE' | 'STALE_TIMESTAMP' | 'UNKNOWN_SESSION'>>;
  reconcileStaleSessions(now: IsoDateTime): Promise<{ checked: number; updated: number; gaveUp: number }>; // worker
  resolveMockReviews(now: IsoDateTime): Promise<{ resolved: number }>;                                     // worker, só com mock ativo
}

// Ports
interface KycProvider {                       // adapters: DiditKycProvider, MockKycProvider
  createSession(input: { accountId: AccountId }): Promise<{ sessionId: string; sessionToken: string }>;
  getDecision(sessionId: string): Promise<{ decision: 'APPROVED' | 'IN_REVIEW' | 'DECLINED' | 'PENDING' }>;
}
interface WebhookVerifier { verify(rawBody: Buffer, headers: Record<string, string>, now: Date): Result<WebhookEvent, 'INVALID_SIGNATURE' | 'STALE_TIMESTAMP'> }
interface KycSessionRepository { insert(s: KycSession): Promise<void>; findBySessionId(id: string): Promise<KycSession | null>; findStale(olderThan: IsoDateTime, notOlderThan: IsoDateTime): Promise<KycSession[]>; markSdkFinished(accountId: AccountId, at: IsoDateTime): Promise<void> }
interface ProcessedEventRepository { tryInsert(eventId: string): Promise<boolean> } // false = já processado (idempotência)
interface AccountStatusPort { applyKycDecision: AccountUseCases['applyKycDecision'] }
```

### C5. `auth`

```ts
interface AuthUseCases {
  login(input: { cpf: Cpf; password: string }): Promise<Result<Tokens & { nextStep: NextStep }, 'INVALID_CREDENTIALS' | 'LOCKED'>>;
  refresh(refreshToken: string): Promise<Result<Tokens, 'INVALID_REFRESH'>>;
  logout(refreshToken: string): Promise<void>;
  createIdentity(input: { cpf: Cpf; password: string }): Promise<Result<{ identityId: string }, 'WEAK_PASSWORD' | 'BREACHED_PASSWORD' | 'PROVIDER_UNAVAILABLE'>>;
  deleteIdentity(identityId: string): Promise<void>;  // compensação na criação da conta
}

interface Tokens { accessToken: string; refreshToken: string; accessExpiresIn: number }
type LockedError = { code: 'LOCKED'; retryAt: IsoDateTime };

// Middleware
type Authenticate = (req: Request, res: Response, next: NextFunction) => void; // valida assinatura, exp, iss, aud; define res.locals.accountId

// Ports
interface IdentityProvider { createUser(cpf: Cpf, password: string): Promise<string>; deleteUser(id: string): Promise<void>; authenticate(cpf: Cpf, password: string): Promise<Tokens | null>; refresh(token: string): Promise<Tokens | null>; revoke(token: string): Promise<void> }
interface LockoutRepository { get(cpfHash: string): Promise<LockoutState>; recordFailure(cpfHash: string, now: IsoDateTime): Promise<LockoutState>; reset(cpfHash: string): Promise<void> } // atômico entre tasks
```

### C6. `notification`

```ts
interface NotificationUseCases {
  registerPushToken(accountId: AccountId, expoPushToken: string): Promise<void>;
  handleAccountStatusChanged(event: { accountId: AccountId; from: AccountStatus; to: AccountStatus }): Promise<void>; // consumidor do outbox
}

// Ports
interface PushTokenRepository { upsert(accountId: AccountId, token: string): Promise<void>; findByAccount(accountId: AccountId): Promise<string[]> }
interface PushSender { send(tokens: string[], message: { title: string; body: string; data: { kind: 'ACCOUNT_UPDATE' } }): Promise<{ failed: string[] }> }
```

---

### API REST `/v1` (adapters HTTP)

| Método e rota | Autenticação | Caso de uso | Histórias |
|---|---|---|---|
| `POST /v1/registration-drafts` | Pública, com rate limiting | `startDraft` | CAD-01, CAD-05 |
| `GET /v1/registration-drafts/current` | Token do rascunho | `getDraft` | CAD-05 |
| `PUT /v1/registration-drafts/current/personal-data` | Token do rascunho | `savePersonalData` | CAD-01, CAD-02 |
| `PUT /v1/registration-drafts/current/address` | Token do rascunho | `saveAddress` | CAD-03 |
| `POST /v1/registration-drafts/current/phone-codes` | Token do rascunho, com rate limiting | `requestPhoneCode` | CAD-04 |
| `POST /v1/registration-drafts/current/phone-verifications` | Token do rascunho, com rate limiting | `verifyPhoneCode` | CAD-04 |
| `DELETE /v1/registration-drafts/current` | Token do rascunho | `discardDraft` | CAD-05 |
| `GET /v1/consent-documents/current` | Pública | `getCurrentDocuments` | CRED-02 |
| `POST /v1/accounts` | Token do rascunho, com rate limiting | `AccountCreationService` | CRED-01, CRED-04 |
| `GET /v1/accounts/me` | JWT | `getMyAccount` | KYC-05, AUT-04 |
| `POST /v1/accounts/me/kyc-retries` | JWT | `requestKycRetry` | KYC-08 |
| `POST /v1/kyc/sessions` | JWT | `startSession` | KYC-01 |
| `POST /v1/kyc/sessions/current/sdk-completions` | JWT | `markSdkFinished` | KYC-02 |
| `POST /v1/webhooks/didit` | HMAC da Didit, com rate limiting | `handleWebhook` | KYC-03 |
| `POST /v1/auth/sessions` | Pública, com rate limiting | `login` | AUT-01, AUT-05 |
| `POST /v1/auth/sessions/refresh` | Refresh token | `refresh` | AUT-02 |
| `DELETE /v1/auth/sessions/current` | JWT | `logout` | AUT-03 |
| `PUT /v1/push-tokens/current` | JWT | `registerPushToken` | NOT-01 |
| `GET /health` e `GET /health/deep` | Interna (ALB) | Health checks | RESILIENCY-06 |

Os nomes exatos dos cabeçalhos (por exemplo, como o token do rascunho é enviado) e os schemas de entrada e saída ficam para o Functional Design.


---

## Serviços e orquestração

Os serviços de aplicação coordenam os casos de uso de mais de um módulo. Cada um é dono de uma transação ou de uma sequência de passos com compensação.

### S1. `AccountCreationService` (API)

**Entrada:** token do rascunho, senha e aceites (tipo, versão e horário).
**Histórias:** CRED-01, CRED-03, CRED-04.

Passos:
1. `registration.getCompletedDraft`. Se o rascunho estiver incompleto, a criação para e responde 409.
2. `account.existsByCpf`. Se o CPF já tiver conta, a criação para e responde 409 com orientação para o login.
3. `auth.createIdentity(cpf, password)` no Cognito. A senha vale só nesta chamada e nunca é gravada.
4. Uma transação no PostgreSQL faz quatro coisas:
   - `account.createAccount`, com status `AGUARDANDO_VALIDACAO`
   - histórico com origem `cadastro`
   - `consent.recordAcceptances`
   - remoção do rascunho
5. Se o passo 4 falhar, `auth.deleteIdentity` faz a compensação e a pessoa recebe um erro genérico para tentar de novo.

A unicidade do CPF tem garantia final na restrição única do banco. A compensação no Cognito evita usuário órfão. Os detalhes de concorrência ficam para o Functional Design.

### S2. `KycFlowService` (API)

**Histórias:** KYC-01, KYC-02.

- **Início:** o `kyc.startSession` cria a sessão no `KycProvider` (Didit ou mock), grava a sessão e devolve o `session_token`. Ele só aceita contas em `AGUARDANDO_VALIDACAO`.
- **Fim do SDK:** o `kyc.markSdkFinished` registra o horário. Esse horário só serve para a consulta periódica e não muda o status.

### S3. `KycDecisionService` (API e worker)

**Histórias:** KYC-03, KYC-04, KYC-06.

Origens da decisão:
- **Webhook (API):** `WebhookVerifier`, depois `ProcessedEventRepository.tryInsert` para idempotência, depois a decisão.
- **Consulta periódica (worker):** `KycProvider.getDecision`.
- **Mock (API e worker):** com o sinalizador ativo, o último dígito do CPF substitui a decisão da Didit. A saída de `EM_ANALISE` acontece depois de 1 minuto.

Todas as origens terminam em `account.applyKycDecision`. Esse caso de uso abre uma transação que valida a transição, atualiza o status, grava o histórico e grava o `AccountStatusChanged` no outbox.

### S4. `AccessService` (API)

**Histórias:** AUT-01, AUT-02, AUT-04, AUT-05.

Passos do login:
1. `LockoutRepository.get(hash do CPF)`. Se estiver bloqueado, responde `LOCKED` com `retryAt`, sem chamar o Cognito.
2. `IdentityProvider.authenticate`.
3. Se falhar, `recordFailure`. Se der certo, `reset` e depois `account.getMyAccount` para calcular o `nextStep`.

A resposta para "CPF sem conta" é igual à de "senha errada", inclusive o bloqueio por CPF.

### S5. `NotificationDispatch` (worker)

**Histórias:** NOT-02.

- O `OutboxDispatcher` lê eventos pendentes em lote, com trava para que as 2 tasks não peguem o mesmo evento.
- O `notification.handleAccountStatusChanged` só envia push quando `from = EM_ANALISE`.
- Falhas do Expo levam a nova tentativa com backoff até um limite [definir no NFR Design]. Depois disso, o evento fica marcado como falho e gera alarme. A falha nunca desfaz o status.

### S6. Rotinas do worker

| Rotina | Intervalo | Trava | Histórias |
|---|---|---|---|
| `OutboxDispatcher` | Contínua, por lotes [definir no NFR Design] | Trava por evento | NOT-02 |
| `KycReconciliationJob` | 30 s nos testes, 5 min em produção | Trava única da rotina | KYC-04 |
| `MockReviewResolverJob` | Por exemplo a cada 15 s, só com mock ativo | Trava única da rotina | KYC-06 |
| `DraftCleanupJob` | [definir no Functional Design] | Trava única da rotina | CAD-05 |

---

### Fluxos ponta a ponta

### Cadastro até a conta

```mermaid
sequenceDiagram
    participant App
    participant API
    participant Cognito
    participant DB as PostgreSQL
    App->>API: POST /v1/registration-drafts
    API->>DB: cria rascunho
    API-->>App: draftToken
    App->>API: PUT personal-data, address, phone-codes, phone-verifications
    API->>DB: atualiza rascunho
    App->>API: POST /v1/accounts (senha, aceites)
    API->>Cognito: createUser
    API->>DB: transação: conta, histórico, aceites, apaga rascunho
    API-->>App: conta criada, próximo passo START_KYC
```

### Validação de identidade até o push

```mermaid
sequenceDiagram
    participant App
    participant API
    participant Didit
    participant DB as PostgreSQL
    participant Worker
    participant Expo as Expo Push
    App->>API: POST /v1/kyc/sessions
    API->>Didit: cria sessão
    API-->>App: session_token
    App->>Didit: SDK (documento e selfie)
    App->>API: POST sdk-completions
    Didit->>API: webhook (HMAC)
    API->>DB: transação: status, histórico, outbox
    Worker->>DB: lê outbox
    Worker->>Expo: push sem dados pessoais
    Worker->>Didit: consulta sessões paradas (reserva)
```

### Text Alternative

```
Cadastro: App cria rascunho -> preenche dados, endereço e celular -> envia senha e aceites
-> API cria usuário no Cognito -> transação grava conta, histórico e aceites e apaga o rascunho.

KYC: App pede sessão -> API cria na Didit e devolve o token -> App roda o SDK -> avisa a API
-> Didit envia webhook -> API valida HMAC e grava status, histórico e outbox na mesma transação
-> Worker entrega o evento e envia o push. Em paralelo, o worker consulta a Didit para sessões paradas.
```


---

## Dependências entre componentes

### Matriz de dependências entre módulos

A linha depende da coluna. "S" é chamada síncrona à interface pública. "E" é evento via outbox.

| De / Para | registration | consent | account | kyc | auth | notification |
|---|---|---|---|---|---|---|
| registration | — | | S (`existsByCpf`) | | | |
| consent | | — | | | | |
| account | | | — | | | E (`AccountStatusChanged`) |
| kyc | | | S (`applyKycDecision`, CPF para o mock) | — | | |
| auth | | | S (`getMyAccount`, `findIdByCpf`) | | — | |
| notification | | | | | | — |
| S1 AccountCreationService | S | S | S | | S | |

Regras:
- Nenhum módulo acessa as tabelas de outro. O acesso passa sempre pela interface pública.
- `consent` e `notification` não dependem de outros módulos de domínio, o que reduz o acoplamento.
- Não há dependência circular. O `account` publica eventos e não conhece o `notification`.
- Os adapters externos (Didit, Cognito, Expo) só são usados pelo módulo dono do port: `kyc`, `auth` e `notification`.

### Padrões de comunicação

| Comunicação | Padrão | Motivo |
|---|---|---|
| App e API | REST/JSON com HTTPS. JWT nas rotas autenticadas e token do rascunho no cadastro | NFR-PLT-05, SECURITY-08 |
| Didit e API | Webhook HTTPS com HMAC | FR-08 |
| Módulo e módulo, mesma requisição | Chamada síncrona em processo | Simplicidade dentro do monólito |
| Status e push | Outbox transacional, entregue pelo worker | Nenhum evento se perde, e a falha do Expo não afeta o status |
| API ou worker e serviços externos | Timeout, retentativa e circuit breaker (P6) | RESILIENCY-10 |
| Worker e worker (2 tasks) | Trava no banco | Execução única das rotinas |

### Diagrama de dependências

```mermaid
flowchart LR
    App["App Expo"]
    subgraph API["Serviço API (ECS)"]
        REG["registration"]
        CON["consent"]
        ACC["account"]
        KYC["kyc"]
        AUT["auth"]
        NOTA["notification (rotas)"]
    end
    subgraph WRK["Serviço Worker (ECS)"]
        OUT["OutboxDispatcher"]
        REC["KycReconciliationJob"]
        MOK["MockReviewResolverJob"]
        DRC["DraftCleanupJob"]
    end
    DB[("RDS PostgreSQL")]
    COG["Cognito"]
    DID["Didit"]
    EXP["Expo Push"]

    App --> API
    App --> DID
    DID -->|webhook| KYC
    REG --> ACC
    KYC --> ACC
    AUT --> ACC
    ACC -->|outbox| DB
    REG --> DB
    CON --> DB
    KYC --> DB
    AUT --> DB
    NOTA --> DB
    AUT --> COG
    KYC --> DID
    OUT --> DB
    OUT --> EXP
    REC --> DID
    REC --> DB
    MOK --> DB
    DRC --> DB
```

### Text Alternative

```
App -> API (REST) e App -> Didit (SDK)
Didit -> API/kyc (webhook)
registration -> account (CPF já existe?)
kyc -> account (aplicar decisão)
auth -> account (status e próximo passo); auth -> Cognito
account -> outbox (no banco) -> Worker/OutboxDispatcher -> Expo Push
Worker/KycReconciliationJob -> Didit e banco
Worker/MockReviewResolverJob e DraftCleanupJob -> banco
Todos os módulos -> RDS PostgreSQL (cada um nas próprias tabelas)
```

### Fluxo de dados pessoais (LGPD)

| Dado | Origem | Onde fica | Quem acessa |
|---|---|---|---|
| Nome, CPF, nascimento, e-mail, renda, endereço, celular | App | Rascunho, depois a conta, no RDS (criptografado) | `registration`, `account` |
| Senha | App | Só no Cognito | `auth`, apenas na chamada |
| Imagens de documento e selfie | App (SDK) | Só na Didit | Nenhum componente da Luby |
| Resultado e ID da sessão Didit | Didit | RDS | `kyc`, `account` |
| Aceites (versão, hash) | App e backend | RDS, só inserção | `consent` |
| Token de push | App | RDS | `notification` |
| Texto do push | Worker | Expo (internacional) | Sem dados pessoais |
