import type { LockoutState, ReserveResult } from '../domain/lockout';

/** Resultado da reserva (T1): a decisão e o estado de antes, para a devolução (R-LCK-06). */
export interface ReservationOutcome {
  result: ReserveResult;
  before: LockoutState;
}

/** Estado do bloqueio por CPF. A chave é o HMAC do CPF (R-LCK-01). */
export interface LockoutRepository {
  /**
   * T1 (NFR Design, seção 1): transação curta que cria o registro se faltar, o bloqueia (`FOR UPDATE`), aplica
   * `reserveAttempt` e grava o resultado. Tentativa recusada por bloqueio não grava nada.
   */
  reserve(cpfKey: string, now: Date): Promise<ReservationOutcome>;
  /** T2, login correto (R-LCK-05): apaga o registro, o que equivale a falhas e nível em zero. */
  settleSuccess(cpfKey: string): Promise<void>;
  /** T2, provedor indisponível (R-LCK-06): devolve a reserva sem desfazer o trabalho de outra reserva. */
  release(cpfKey: string, before: LockoutState, reserved: LockoutState): Promise<void>;
  /** Apaga os registros ociosos há mais de 24 h (R-LCK-07). Devolve quantos apagou. */
  deleteIdle(now: Date, limit: number): Promise<number>;
}

export interface TokenFamilyRow {
  tokenHash: string;
  familyId: string;
  accountId: string;
  familyStartedAt: Date;
  issuedAt: Date;
  replacedAt: Date | null;
  revokedAt: Date | null;
}

export type NewTokenRow = Pick<
  TokenFamilyRow,
  'tokenHash' | 'familyId' | 'accountId' | 'familyStartedAt' | 'issuedAt'
>;

/** Famílias de refresh tokens: só o SHA-256 do token é gravado (U4-NFR-SEG-07). */
export interface TokenFamilyRepository {
  insert(row: NewTokenRow): Promise<void>;
  find(tokenHash: string): Promise<TokenFamilyRow | null>;
  /** Marca o token antigo como substituído (se ainda não estava) e grava o novo na mesma família, numa transação. */
  rotate(oldTokenHash: string, next: NewTokenRow, now: Date): Promise<void>;
  /** Marca a família inteira como revogada. Devolve quantos tokens marcou. */
  revokeFamily(familyId: string, now: Date): Promise<number>;
  /** Apaga as famílias com mais de 7 dias ou revogadas há mais de 24 h. */
  deleteStale(now: Date, limit: number): Promise<number>;
}
