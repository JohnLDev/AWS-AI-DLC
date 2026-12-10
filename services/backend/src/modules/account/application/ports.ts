import type { StoredConsentRecord } from '../../consent/domain/record';
import type { AccountStatus, NewAccount, StatusHistoryEntry } from '../domain/account';

export interface AccountRepository {
  existsByCpf(cpf: string): Promise<boolean>;
  findIdByCpf(cpf: string): Promise<string | null>;
  findStatus(accountId: string): Promise<AccountStatus | null>;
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
