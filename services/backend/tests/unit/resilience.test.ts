import { BrokenCircuitError } from 'cockatiel';
import {
  TransientError,
  createPolicy,
  isCircuitOpen,
  diditPolicy,
  cognitoPolicy,
  expoPolicy,
} from '../../src/platform/resilience/policies';

describe('políticas de resiliência (RESILIENCY-10)', () => {
  it('cancela a chamada no timeout', async () => {
    const policy = createPolicy({ timeoutMs: 20 });
    await expect(policy.execute(() => new Promise((resolve) => setTimeout(resolve, 200)))).rejects.toThrow();
  });

  it('repete erros temporários até o limite', async () => {
    const policy = createPolicy({ timeoutMs: 1_000, retries: 2, initialBackoffMs: 1 });
    const fn = jest
      .fn()
      .mockRejectedValueOnce(new TransientError('503'))
      .mockRejectedValueOnce(new TransientError('503'))
      .mockResolvedValue('ok');
    await expect(policy.execute(fn)).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('não repete erros de negócio', async () => {
    const policy = createPolicy({ timeoutMs: 1_000, retries: 2, initialBackoffMs: 1 });
    const fn = jest.fn().mockRejectedValue(new Error('400 bad request'));
    await expect(policy.execute(fn)).rejects.toThrow('400');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('abre o circuit breaker depois de N falhas seguidas e falha rápido', async () => {
    const policy = createPolicy({ timeoutMs: 1_000, breaker: { threshold: 3, halfOpenAfterMs: 60_000 } });
    const fn = jest.fn().mockRejectedValue(new Error('down'));
    for (let i = 0; i < 3; i += 1) await expect(policy.execute(fn)).rejects.toThrow('down');
    const error = await policy.execute(fn).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BrokenCircuitError);
    expect(isCircuitOpen(error)).toBe(true);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('as fábricas por dependência executam chamadas bem-sucedidas', async () => {
    for (const factory of [diditPolicy, cognitoPolicy, expoPolicy]) {
      await expect(factory().execute(async () => 42)).resolves.toBe(42);
    }
  });
});
