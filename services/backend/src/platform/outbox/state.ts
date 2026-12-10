import type { OutboxStatus } from '../db/schema';

/** Valores do NFR Design (seção 1.2). */
export const OUTBOX = {
  batchSize: 20,
  busyPollMs: 1_000,
  idlePollMs: 5_000,
  baseDelayMs: 5_000,
  jitterRatio: 0.2,
  maxAttempts: 10,
} as const;

/** Espera antes da próxima tentativa: 5 s × 2^(tentativas − 1), com jitter de ±20%. */
export function backoffDelayMs(attempts: number, random: () => number = Math.random): number {
  if (!Number.isInteger(attempts) || attempts < 1) throw new Error('attempts must be a positive integer');
  const base = OUTBOX.baseDelayMs * 2 ** (attempts - 1);
  const jitter = (random() * 2 - 1) * OUTBOX.jitterRatio;
  return Math.round(base * (1 + jitter));
}

export interface OutboxState {
  status: OutboxStatus;
  attempts: number;
  nextAttemptAt: Date;
  deliveredAt: Date | null;
  lastError: string | null;
}

export type DeliveryOutcome = { ok: true } | { ok: false; errorCode: string };

/** R5.3: transições do outbox. `ENTREGUE` e `FALHOU` são finais. */
export function applyDeliveryOutcome(
  state: OutboxState,
  outcome: DeliveryOutcome,
  now: Date,
  random: () => number = Math.random,
): OutboxState {
  if (state.status !== 'PENDENTE') return state;
  const attempts = state.attempts + 1;
  if (outcome.ok) {
    return {
      status: 'ENTREGUE',
      attempts,
      nextAttemptAt: state.nextAttemptAt,
      deliveredAt: now,
      lastError: null,
    };
  }
  if (attempts >= OUTBOX.maxAttempts) {
    return {
      status: 'FALHOU',
      attempts,
      nextAttemptAt: state.nextAttemptAt,
      deliveredAt: null,
      lastError: outcome.errorCode,
    };
  }
  return {
    status: 'PENDENTE',
    attempts,
    nextAttemptAt: new Date(now.getTime() + backoffDelayMs(attempts, random)),
    deliveredAt: null,
    lastError: outcome.errorCode,
  };
}

/** Código de erro seguro para guardar em `last_error`: sem mensagem livre, que pode conter dados pessoais. */
export function errorCodeOf(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string')
    return error.code.slice(0, 64);
  if (error instanceof Error) return error.name.slice(0, 64);
  return 'UNKNOWN_ERROR';
}
