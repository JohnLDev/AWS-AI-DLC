import {
  OUTBOX,
  applyDeliveryOutcome,
  backoffDelayMs,
  errorCodeOf,
  type OutboxState,
} from '../../src/platform/outbox/state';
import {
  PersonalDataInPayloadError,
  assertNoPersonalData,
  findForbiddenKey,
} from '../../src/platform/outbox/pii-guard';
import { JobScheduler } from '../../src/platform/jobs/scheduler';
import { parseArgs } from '../../scripts/outbox-reprocess';

const NOW = new Date('2026-12-09T12:00:00Z');
const pending: OutboxState = {
  status: 'PENDENTE',
  attempts: 0,
  nextAttemptAt: NOW,
  deliveredAt: null,
  lastError: null,
};

describe('backoff do outbox', () => {
  it('começa em 5 s e dobra a cada tentativa, sem jitter', () => {
    expect(backoffDelayMs(1, () => 0.5)).toBe(5_000);
    expect(backoffDelayMs(2, () => 0.5)).toBe(10_000);
    expect(backoffDelayMs(9, () => 0.5)).toBe(1_280_000);
  });

  it('rejeita número de tentativas inválido', () => {
    expect(() => backoffDelayMs(0)).toThrow();
  });

  it('as 9 esperas até o limite somam cerca de 43 minutos', () => {
    let total = 0;
    for (let attempt = 1; attempt < OUTBOX.maxAttempts; attempt += 1)
      total += backoffDelayMs(attempt, () => 0.5);
    expect(Math.round(total / 60_000)).toBe(43);
  });
});

describe('transições do outbox (R5.3)', () => {
  it('sucesso: ENTREGUE com deliveredAt', () => {
    expect(applyDeliveryOutcome(pending, { ok: true }, NOW)).toMatchObject({
      status: 'ENTREGUE',
      attempts: 1,
      deliveredAt: NOW,
    });
  });

  it('falha abaixo do limite: continua PENDENTE com nova data', () => {
    const next = applyDeliveryOutcome(pending, { ok: false, errorCode: 'EXPO_DOWN' }, NOW, () => 0.5);
    expect(next).toMatchObject({ status: 'PENDENTE', attempts: 1, lastError: 'EXPO_DOWN' });
    expect(next.nextAttemptAt.getTime() - NOW.getTime()).toBe(5_000);
  });

  it('falha no limite: FALHOU', () => {
    const next = applyDeliveryOutcome(
      { ...pending, attempts: OUTBOX.maxAttempts - 1 },
      { ok: false, errorCode: 'X' },
      NOW,
    );
    expect(next.status).toBe('FALHOU');
  });

  it('estados finais não mudam', () => {
    const delivered: OutboxState = { ...pending, status: 'ENTREGUE', attempts: 1 };
    expect(applyDeliveryOutcome(delivered, { ok: false, errorCode: 'X' }, NOW)).toBe(delivered);
  });

  it('errorCodeOf não usa a mensagem livre do erro', () => {
    expect(errorCodeOf(Object.assign(new Error('cpf 52998224725'), { code: 'ECONNRESET' }))).toBe(
      'ECONNRESET',
    );
    expect(errorCodeOf(new TypeError('cpf 52998224725'))).toBe('TypeError');
    expect(errorCodeOf('x')).toBe('UNKNOWN_ERROR');
  });
});

describe('payload sem dados pessoais (R5.4)', () => {
  it('aceita IDs e status', () => {
    expect(() => assertNoPersonalData({ accountId: 'a1', from: 'EM_ANALISE', to: 'APROVADA' })).not.toThrow();
  });

  it('rejeita CPF em qualquer nível, inclusive em lista e com outra grafia', () => {
    expect(() => assertNoPersonalData({ account: { cpf: '1' } })).toThrow(PersonalDataInPayloadError);
    expect(findForbiddenKey({ items: [{ Full_Name: 'x' }] })).toBe('Full_Name');
    expect(findForbiddenKey({ push_token: 'x' })).toBe('push_token');
  });
});

describe('JobScheduler', () => {
  it('rejeita rotinas com nome ou chave de trava duplicados', () => {
    const job = { name: 'a', lockKey: 1, intervalMs: 10, timeoutMs: 10, run: async () => undefined };
    expect(() => new JobScheduler([job, { ...job, name: 'b' }], async () => 'OK')).toThrow();
  });

  it('executa cada rotina e reagenda, sem sobrepor', async () => {
    jest.useFakeTimers();
    const execute = jest.fn().mockResolvedValue('OK');
    const scheduler = new JobScheduler(
      [{ name: 'a', lockKey: 1, intervalMs: 1_000, timeoutMs: 100, run: async () => undefined }],
      execute,
    );
    scheduler.start();
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(1_000);
    await jest.advanceTimersByTimeAsync(1_000);
    scheduler.stop();
    await jest.advanceTimersByTimeAsync(5_000);
    expect(execute).toHaveBeenCalledTimes(3);
    jest.useRealTimers();
  });
});

describe('script de reprocessamento (RB-06)', () => {
  it('exige operador e IDs UUID', () => {
    const id = '8f9c2a3e-1b2c-4d5e-8f60-123456789abc';
    expect(parseArgs(['--operator', 'ana', id])).toEqual({ operator: 'ana', ids: [id] });
    expect(() => parseArgs([id])).toThrow('--operator');
    expect(() => parseArgs(['--operator', 'ana', 'not-a-uuid'])).toThrow('UUID');
  });
});
