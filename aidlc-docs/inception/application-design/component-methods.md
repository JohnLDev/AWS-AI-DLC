# Métodos dos componentes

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

## C1. `registration`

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

## C2. `consent`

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

## C3. `account`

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

## C4. `kyc`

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

## C5. `auth`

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

## C6. `notification`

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

## API REST `/v1` (adapters HTTP)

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
