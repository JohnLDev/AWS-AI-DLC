/**
 * Bloqueio progressivo do login por CPF (R-LCK, AUT-05). Funções puras: o relógio entra por parâmetro e nada faz I/O.
 *
 * - A escada vai de 15 min (nível 1) a 24 h (níveis 8 e 9): `min(15 min * 2^(n-1), 24 h)`.
 * - A tentativa é contada ANTES de ir ao provedor (R-LCK-04). A terceira falha seguida já grava o bloqueio, e o
 *   login correto que a segue o desfaz (`settleSuccess`).
 */
export const FAILURES_PER_LEVEL = 3;
export const MAX_LEVEL = 9;
export const MINUTE_MS = 60_000;
export const MAX_LOCK_MS = 24 * 60 * MINUTE_MS;
/** Sem tentativa errada possível por 24 h (contadas do fim do último bloqueio), o nível volta a zero (Q1 A). */
export const DECAY_MS = 24 * 60 * MINUTE_MS;

export interface LockoutState {
  /** Erros seguidos desde o último bloqueio (0 a 2 em repouso). */
  consecutiveFailures: number;
  /** 0 = sem histórico de bloqueio; 1 a 9 = nível do último bloqueio aplicado. */
  level: number;
  lockedUntil: Date | null;
  lastFailureAt: Date | null;
}

export const emptyLockout = (): LockoutState => ({
  consecutiveFailures: 0,
  level: 0,
  lockedUntil: null,
  lastFailureAt: null,
});

/** Duração do bloqueio do nível (em ms). Nível 0 ou negativo não bloqueia. Nunca diminui com o nível e nunca passa de 24 h. */
export function lockDuration(level: number): number {
  if (level <= 0) return 0;
  const capped = Math.min(Math.floor(level), MAX_LEVEL);
  return Math.min(15 * MINUTE_MS * 2 ** (capped - 1), MAX_LOCK_MS);
}

export type ReserveResult =
  | { decision: 'LOCKED'; retryAt: Date; state: LockoutState }
  | {
      decision: 'ALLOW';
      state: LockoutState;
      /** Verdadeiro quando esta tentativa provocou o bloqueio (a terceira falha seguida). */
      locked: boolean;
    };

/** Início da contagem do decaimento: o fim do último bloqueio ou, sem bloqueio, a última falha. */
function idleSince(state: LockoutState): number | null {
  const times = [state.lastFailureAt?.getTime(), state.lockedUntil?.getTime()].filter(
    (value): value is number => value !== undefined,
  );
  return times.length ? Math.max(...times) : null;
}

/**
 * R-LCK-04. Confere o bloqueio, aplica o decaimento de 24 h e soma a tentativa. Tentativa recusada por bloqueio não conta.
 */
export function reserveAttempt(input: LockoutState, now: Date): ReserveResult {
  if (input.lockedUntil && input.lockedUntil.getTime() > now.getTime()) {
    return { decision: 'LOCKED', retryAt: input.lockedUntil, state: input };
  }
  let state = input;
  const idle = idleSince(state);
  if (idle !== null && now.getTime() - idle >= DECAY_MS) state = emptyLockout();
  let consecutiveFailures = state.consecutiveFailures + 1;
  let level = state.level;
  let lockedUntil = state.lockedUntil;
  let locked = false;
  if (consecutiveFailures >= FAILURES_PER_LEVEL) {
    level = Math.min(level + 1, MAX_LEVEL);
    lockedUntil = new Date(now.getTime() + lockDuration(level));
    consecutiveFailures = 0;
    locked = true;
  }
  return {
    decision: 'ALLOW',
    locked,
    state: { consecutiveFailures, level, lockedUntil, lastFailureAt: new Date(now) },
  };
}

/** R-LCK-05: login correto zera falhas, nível e bloqueio (inclusive o que a própria tentativa provocou). */
export function settleSuccess(): LockoutState {
  return emptyLockout();
}

const sameTime = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);
const sameState = (a: LockoutState, b: LockoutState) =>
  a.consecutiveFailures === b.consecutiveFailures &&
  a.level === b.level &&
  sameTime(a.lockedUntil, b.lockedUntil) &&
  sameTime(a.lastFailureAt, b.lastFailureAt);

/**
 * R-LCK-06: o provedor estava indisponível, então a reserva é devolvida. Se ninguém mexeu no registro desde a
 * reserva (`current` igual a `reserved`), volta ao estado de antes (`before`). Se outra operação mexeu, só a falha
 * seguida desta reserva é subtraída, para nunca desfazer o trabalho de uma reserva concorrente.
 */
export function releaseReservation(
  current: LockoutState,
  before: LockoutState,
  reserved: LockoutState,
): LockoutState {
  if (sameState(current, reserved)) return before;
  return current.consecutiveFailures > 0
    ? { ...current, consecutiveFailures: current.consecutiveFailures - 1 }
    : current;
}
