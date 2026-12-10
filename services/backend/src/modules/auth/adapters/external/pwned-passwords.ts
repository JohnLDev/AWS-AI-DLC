import {
  BrokenCircuitError,
  ConsecutiveBreaker,
  TaskCancelledError,
  TimeoutStrategy,
  circuitBreaker,
  handleAll,
  timeout,
  wrap,
} from 'cockatiel';
import { pwnedRange, rangeContainsSuffix } from '../../domain/pwned';
import type { BreachCheckResult, BreachedPasswordChecker } from '../../domain/identity';

export const PWNED = {
  url: 'https://api.pwnedpasswords.com/range/',
  timeoutMs: 2_000,
  breakerThreshold: 5,
  halfOpenAfterMs: 60_000,
} as const;

/** NFR Design U2, seção 4: timeout de 2 s, sem retentativa, breaker de 5 falhas e 60 s. */
export class PwnedPasswordsChecker implements BreachedPasswordChecker {
  private readonly policy = wrap(
    circuitBreaker(handleAll, {
      halfOpenAfter: PWNED.halfOpenAfterMs,
      breaker: new ConsecutiveBreaker(PWNED.breakerThreshold),
    }),
    timeout(PWNED.timeoutMs, TimeoutStrategy.Aggressive),
  );

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async check(password: string): Promise<BreachCheckResult> {
    const { prefix, suffix } = pwnedRange(password);
    try {
      const body = await this.policy.execute(async ({ signal }) => {
        const response = await this.fetchImpl(`${PWNED.url}${prefix}`, {
          headers: { 'Add-Padding': 'true', 'User-Agent': 'kyc-onboarding' },
          signal,
        });
        if (!response.ok) throw new Error(`HTTP_${response.status}`);
        return response.text();
      });
      return rangeContainsSuffix(body, suffix) ? { result: 'BREACHED' } : { result: 'CLEAR' };
    } catch (error) {
      if (error instanceof BrokenCircuitError) return { result: 'SKIPPED', reason: 'CIRCUIT_OPEN' };
      if (error instanceof TaskCancelledError) return { result: 'SKIPPED', reason: 'TIMEOUT' };
      return { result: 'SKIPPED', reason: 'HTTP_ERROR' };
    }
  }
}

/** PWNED_CHECK_ENABLED=false: usado nos testes automatizados. */
export const disabledBreachChecker: BreachedPasswordChecker = {
  check: async () => ({ result: 'SKIPPED', reason: 'DISABLED' }),
};
