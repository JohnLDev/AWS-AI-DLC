import {
  BrokenCircuitError,
  ConsecutiveBreaker,
  ExponentialBackoff,
  TaskCancelledError,
  TimeoutStrategy,
  circuitBreaker,
  handleAll,
  handleWhen,
  noop,
  retry,
  timeout,
  wrap,
  type IPolicy,
} from 'cockatiel';

/** Valores do NFR Design (nfr-design-patterns.md, seção 1.1). */
export const RESILIENCE = {
  didit: { timeoutMs: 10_000, breakerThreshold: 10, halfOpenAfterMs: 30_000 },
  cognito: { timeoutMs: 5_000, retries: 2 },
  expo: { timeoutMs: 5_000, retries: 2 },
} as const;

/** Erro temporário: timeout, 5xx ou limite de taxa. Erros de negócio (4xx) não são repetidos. */
export class TransientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransientError';
  }
}

export function isTransient(error: unknown): boolean {
  return error instanceof TransientError || error instanceof TaskCancelledError;
}

export interface PolicyOptions {
  timeoutMs: number;
  retries?: number;
  breaker?: { threshold: number; halfOpenAfterMs: number };
  initialBackoffMs?: number;
}

/** Timeout por tentativa, retentativa só para erros temporários e circuit breaker opcional (RESILIENCY-10). */
export function createPolicy(options: PolicyOptions): IPolicy {
  const perAttemptTimeout = timeout(options.timeoutMs, TimeoutStrategy.Aggressive);
  const retryPolicy =
    options.retries && options.retries > 0
      ? retry(handleWhen(isTransient), {
          maxAttempts: options.retries,
          backoff: new ExponentialBackoff({ initialDelay: options.initialBackoffMs ?? 200, maxDelay: 2_000 }),
        })
      : noop;
  const breakerPolicy = options.breaker
    ? circuitBreaker(handleAll, {
        halfOpenAfter: options.breaker.halfOpenAfterMs,
        breaker: new ConsecutiveBreaker(options.breaker.threshold),
      })
    : noop;
  return wrap(breakerPolicy, retryPolicy, perAttemptTimeout);
}

export const diditPolicy = () =>
  createPolicy({
    timeoutMs: RESILIENCE.didit.timeoutMs,
    breaker: {
      threshold: RESILIENCE.didit.breakerThreshold,
      halfOpenAfterMs: RESILIENCE.didit.halfOpenAfterMs,
    },
  });
export const cognitoPolicy = () =>
  createPolicy({ timeoutMs: RESILIENCE.cognito.timeoutMs, retries: RESILIENCE.cognito.retries });
export const expoPolicy = () =>
  createPolicy({ timeoutMs: RESILIENCE.expo.timeoutMs, retries: RESILIENCE.expo.retries });

export function isCircuitOpen(error: unknown): boolean {
  return error instanceof BrokenCircuitError;
}

/** Breaker que só conta os erros que `countsAsFailure` aceita (por exemplo, não conta credencial recusada). */
export function createBreaker(options: {
  threshold: number;
  halfOpenAfterMs: number;
  countsAsFailure: (error: unknown) => boolean;
}) {
  return circuitBreaker(handleWhen(options.countsAsFailure), {
    halfOpenAfter: options.halfOpenAfterMs,
    breaker: new ConsecutiveBreaker(options.threshold),
  });
}

/**
 * Compõe o breaker (opcional, pode ser compartilhado entre políticas), as repetições (só para o que `retryWhen`
 * aceita, com recuo exponencial e variação aleatória) e o timeout por tentativa (RESILIENCY-10).
 */
export function composePolicy(parts: {
  timeoutMs: number;
  breaker?: IPolicy;
  retries?: { attempts: number; retryWhen: (error: unknown) => boolean; initialDelayMs?: number };
}): IPolicy {
  const perAttempt = timeout(parts.timeoutMs, TimeoutStrategy.Aggressive);
  const retryPolicy =
    parts.retries && parts.retries.attempts > 0
      ? retry(handleWhen(parts.retries.retryWhen), {
          maxAttempts: parts.retries.attempts,
          backoff: new ExponentialBackoff({
            initialDelay: parts.retries.initialDelayMs ?? 200,
            maxDelay: 2_000,
          }),
        })
      : noop;
  return wrap(parts.breaker ?? noop, retryPolicy, perAttempt);
}

export function isTimeout(error: unknown): boolean {
  return error instanceof TaskCancelledError;
}
