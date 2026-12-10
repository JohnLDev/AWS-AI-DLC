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
