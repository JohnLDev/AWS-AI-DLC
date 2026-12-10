import fc from 'fast-check';
import request from 'supertest';
import { evaluateStartup, type MockSettings } from '../../src/platform/config';
import {
  OUTBOX,
  applyDeliveryOutcome,
  backoffDelayMs,
  type OutboxState,
} from '../../src/platform/outbox/state';
import { FORBIDDEN_PAYLOAD_KEYS, findForbiddenKey } from '../../src/platform/outbox/pii-guard';
import { createHttpApp } from '../../src/platform/http/app';
import { memoryLogger } from '../helpers';

const mockSettingsArb: fc.Arbitrary<MockSettings> = fc.record({
  kycMock: fc.boolean(),
  phoneCodeSimulated: fc.boolean(),
  adapters: fc.record({
    kyc: fc.constantFrom('mock' as const, 'real' as const),
    identity: fc.constantFrom('mock' as const, 'real' as const),
    push: fc.constantFrom('mock' as const, 'real' as const),
  }),
});
const envNameArb = fc.oneof(
  fc.constantFrom('local', 'workshop', 'production', 'staging', ''),
  fc.string({ maxLength: 12 }),
);

describe('trava de configuração (propriedade)', () => {
  it('só inicia com APP_ENV conhecido e mocks permitidos nesse ambiente', () => {
    fc.assert(
      fc.property(
        fc.option(envNameArb, { nil: undefined }),
        mockSettingsArb,
        fc.uniqueArray(envNameArb, { maxLength: 4 }),
        fc.uniqueArray(envNameArb, { maxLength: 4 }),
        (appEnv, settings, known, mockAllowed) => {
          const decision = evaluateStartup(appEnv, settings, {
            knownEnvironments: known,
            mockAllowedEnvironments: mockAllowed,
          });
          const anyMock =
            settings.kycMock ||
            settings.phoneCodeSimulated ||
            Object.values(settings.adapters).includes('mock');
          const expected =
            appEnv !== undefined && known.includes(appEnv) && (!anyMock || mockAllowed.includes(appEnv));
          return decision.allowed === expected;
        },
      ),
    );
  });
});

type Outcome = { ok: true } | { ok: false; errorCode: string };
const outcomeArb: fc.Arbitrary<Outcome> = fc.oneof(
  fc.constant({ ok: true } as const),
  fc
    .constantFrom('EXPO_DOWN', 'TIMEOUT', 'NO_CONSUMER')
    .map((errorCode) => ({ ok: false, errorCode }) as const),
);

describe('máquina de estados do outbox (PBT-06)', () => {
  it('segue o modelo: tentativas nunca diminuem, estados finais não mudam, FALHOU só no limite', () => {
    fc.assert(
      fc.property(
        fc.array(outcomeArb, { maxLength: 15 }),
        fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        (outcomes, r) => {
          const now = new Date('2026-12-09T12:00:00Z');
          let state: OutboxState = {
            status: 'PENDENTE',
            attempts: 0,
            nextAttemptAt: now,
            deliveredAt: null,
            lastError: null,
          };
          // Modelo simplificado
          let model = { status: 'PENDENTE' as OutboxState['status'], attempts: 0 };
          for (const outcome of outcomes) {
            const previous = state;
            state = applyDeliveryOutcome(state, outcome, now, () => r);
            if (model.status === 'PENDENTE') {
              model = {
                attempts: model.attempts + 1,
                status: outcome.ok
                  ? 'ENTREGUE'
                  : model.attempts + 1 >= OUTBOX.maxAttempts
                    ? 'FALHOU'
                    : 'PENDENTE',
              };
            }
            if (state.attempts < previous.attempts) return false;
            if (previous.status !== 'PENDENTE' && state !== previous) return false;
            if (state.status !== model.status || state.attempts !== model.attempts) return false;
            if (state.status === 'FALHOU' && state.attempts !== OUTBOX.maxAttempts) return false;
          }
          return true;
        },
      ),
    );
  });

  it('o backoff fica dentro de ±20% do valor base', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: OUTBOX.maxAttempts }),
        fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        (attempts, r) => {
          const base = OUTBOX.baseDelayMs * 2 ** (attempts - 1);
          const delay = backoffDelayMs(attempts, () => r);
          return delay >= Math.floor(base * 0.8) && delay <= Math.ceil(base * 1.2);
        },
      ),
    );
  });
});

describe('payload do outbox (propriedade)', () => {
  const forbiddenKeyArb = fc.constantFrom(...FORBIDDEN_PAYLOAD_KEYS);
  const safeKeyArb = fc.constantFrom('accountId', 'from', 'to', 'eventVersion', 'origin');

  it('detecta campo pessoal em qualquer profundidade', () => {
    fc.assert(
      fc.property(forbiddenKeyArb, fc.array(safeKeyArb, { maxLength: 4 }), (key, path) => {
        let payload: Record<string, unknown> = { [key]: 'x' };
        for (const segment of path) payload = { [segment]: payload };
        return findForbiddenKey(payload) === key;
      }),
    );
  });

  it('aceita payloads só com chaves seguras', () => {
    fc.assert(
      fc.property(fc.dictionary(safeKeyArb, fc.string()), (payload) => findForbiddenKey(payload) === null),
    );
  });
});

describe('erro 500 (propriedade)', () => {
  it('para qualquer exceção, a resposta é genérica e não contém o texto da exceção', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 8, maxLength: 40 }).filter((s) => /[a-z]{4}/i.test(s)),
        async (message) => {
          const { logger } = memoryLogger();
          const app = createHttpApp({
            logger,
            routes: [
              {
                method: 'get',
                path: '/x',
                access: { kind: 'public', reason: 'test' },
                handler: () => {
                  throw new Error(message);
                },
              },
            ],
          });
          const res = await request(app).get('/x');
          return res.status === 500 && res.body.code === 'INTERNAL_ERROR' && !res.text.includes(message);
        },
      ),
      { numRuns: 30 },
    );
  });
});
