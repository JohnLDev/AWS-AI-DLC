import type { StoredConsentRecord } from '../../consent/domain/record';
import type { AccountStatus, NewAccount, StatusHistoryEntry, StatusOrigin } from '../domain/account';

export interface AccountRepository {
  existsByCpf(cpf: string): Promise<boolean>;
  findIdByCpf(cpf: string): Promise<string | null>;
  findStatus(accountId: string): Promise<AccountStatus | null>;
  /** Estado da conta para `GET /v1/accounts/me` (U3). Nunca devolve dados pessoais. */
  findState(accountId: string): Promise<AccountState | null>;
  /** Transição mais recente para `NEGADA` no histórico (R-RTY-02). */
  lastDeclinedAt(accountId: string): Promise<Date | null>;
  /** U4: status e nome completo, só para a tela inicial (R-HOM). O nome nunca sai inteiro da API. */
  findHome(accountId: string): Promise<{ status: AccountStatus; fullName: string } | null>;
}

export interface AccountState {
  id: string;
  status: AccountStatus;
  retryCount: number;
}

/** Operações gravadas numa única transação na criação da conta (F-U2-4, passo 6). */
export interface AccountCreationTx {
  /** Lança CpfAlreadyRegisteredError se a restrição única do CPF falhar (R-ACC-04). */
  insertAccount(account: NewAccount): Promise<void>;
  insertStatusHistory(entry: StatusHistoryEntry): Promise<void>;
  insertConsentRecords(records: StoredConsentRecord[]): Promise<void>;
  /** Marca o rascunho como concluído e apaga dele os dados pessoais e os aceites (R-ACC-07). */
  completeDraft(draftId: string, accountId: string, now: Date): Promise<void>;
  deleteIdentityIntent(accountId: string): Promise<void>;
}

export interface AccountCreationUnitOfWork {
  run<T>(work: (tx: AccountCreationTx) => Promise<T>): Promise<T>;
}

/** Intenções de identidade (NFR Design U2, seção 3). */
export interface IdentityIntentRepository {
  create(accountId: string, now: Date): Promise<void>;
  delete(accountId: string): Promise<void>;
  findStale(createdBefore: Date, limit: number): Promise<{ accountId: string; failedAttempts: number }[]>;
  recordFailure(accountId: string): Promise<number>;
}

/** Conta lida com o registro bloqueado (`SELECT ... FOR UPDATE`). O CPF serve só ao mock, e nunca vai para log. */
export interface LockedAccount extends AccountState {
  cpf: string;
}

export interface StatusChange {
  accountId: string;
  from: AccountStatus;
  to: AccountStatus;
  origin: StatusOrigin;
  eventId: string | null;
  now: Date;
  /** Id da linha do histórico. */
  historyId: string;
  /** Nova tentativa: soma 1 a `kyc_retry_count` (R-RTY-04). */
  incrementRetry?: boolean;
}

/**
 * Operações de uma transação que muda o status da conta (R-STS-04). A conta é bloqueada primeiro, e
 * `changeStatus` grava as três coisas juntas: o novo status, a linha do histórico e o evento `AccountStatusChanged`.
 */
export interface AccountStatusTx {
  lockAccount(accountId: string): Promise<LockedAccount | null>;
  changeStatus(change: StatusChange): Promise<void>;
  lastDeclinedAt(accountId: string): Promise<Date | null>;
}

export interface AccountStatusUnitOfWork {
  run<T>(work: (tx: AccountStatusTx) => Promise<T>): Promise<T>;
}

/** Sessão de KYC ativa vista pela conta (R-ACC-02). A conta não conhece o módulo `kyc`. */
export interface ActiveSessionReader {
  findActiveSession(accountId: string): Promise<{
    status: 'ABERTA' | 'SDK_CONCLUIDO' | 'EM_ANALISE';
    pollStoppedAt: Date | null;
  } | null>;
}
