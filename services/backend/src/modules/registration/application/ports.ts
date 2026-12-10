import type { Draft } from '../domain/draft';
import type { PhoneCodeRecord, VerifyOutcome } from '../domain/phone-code';

export interface DraftRepository {
  create(draft: Draft): Promise<void>;
  findByTokenHash(tokenHash: string): Promise<Draft | null>;
  update(draft: Draft): Promise<void>;
  delete(id: string): Promise<void>;
  /** Apaga em lote rascunhos vencidos e concluídos antes de `completedBefore` (R-DRF-04). */
  deleteExpired(now: Date, completedBefore: Date, limit: number): Promise<number>;
}

export interface PhoneCodeStats {
  lastCreatedAt: Date | null;
  sentToPhoneLastHour: number;
  oldestToPhoneLastHour: Date | null;
  sentForDraftLastDay: number;
  oldestForDraftLastDay: Date | null;
}

export interface PhoneCodeRepository {
  stats(draftId: string, phone: string, now: Date): Promise<PhoneCodeStats>;
  /** Invalida os códigos ativos do rascunho e grava o novo (R-PHN-03). */
  replaceActive(record: PhoneCodeRecord, now: Date): Promise<void>;
  /**
   * Busca o código ativo mais recente com a linha travada, aplica `decide` e grava o novo estado,
   * tudo numa transação (F-U2-2).
   */
  verifyAtomically(
    draftId: string,
    decide: (record: PhoneCodeRecord | null) => { outcome: VerifyOutcome; next: PhoneCodeRecord | null },
  ): Promise<VerifyOutcome>;
}

export interface AccountLookup {
  existsByCpf(cpf: string): Promise<boolean>;
}

export interface PhoneCodeSender {
  send(phone: string, code: string): Promise<void>;
}
