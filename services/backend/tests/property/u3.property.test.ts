import { createHmac } from 'node:crypto';
import fc from 'fast-check';
import { ACCOUNT_STATUSES, NEXT_STEPS, type AccountStatus } from '@kyc/shared';
import { AccountInvariantError, deriveNextStep } from '../../src/modules/account/domain/next-step';
import { addCalendarMonthsUtc, retryAvailableAt } from '../../src/modules/account/domain/retry-deadline';
import {
  decisionToStatus,
  evaluateTransition,
  type KycDecision,
} from '../../src/modules/account/domain/status-machine';
import { canonicalJson } from '../../src/modules/kyc/domain/canonical-json';
import { mockPolicyForCpf } from '../../src/modules/kyc/domain/mock-policy';
import { verifyDiditWebhook } from '../../src/modules/kyc/domain/webhook-verifier';
import { buildU3 } from '../support/u3-memory';

const DAY = 86_400_000;
const START = new Date('2026-12-10T12:00:00.000Z').getTime();

const statusArb = fc.constantFrom<AccountStatus>(...ACCOUNT_STATUSES);
const decisionArb = fc.constantFrom<KycDecision>('APPROVED', 'IN_REVIEW', 'DECLINED');
const dateArb = fc.date({
  min: new Date('2020-01-01T00:00:00Z'),
  max: new Date('2040-12-31T23:59:59Z'),
  noInvalidDate: true,
});

type Step = { kind: 'decision'; decision: KycDecision } | { kind: 'retry'; waitDays: number };
const stepArb: fc.Arbitrary<Step> = fc.oneof(
  decisionArb.map((decision): Step => ({ kind: 'decision', decision })),
  fc.integer({ min: 0, max: 200 }).map((waitDays): Step => ({ kind: 'retry', waitDays })),
);

/** Contas com a sessão aberta pelo caminho do banco em memória. */
async function openSession(u3: ReturnType<typeof buildU3>, accountId: string) {
  await u3.kyc.startSession(accountId);
  const session = u3.store.sessionsOf(accountId).find((s) => s.status === 'ABERTA');
  if (!session) throw new Error('session not created');
  return session;
}

describe('PBT-06: a máquina de estados contra um modelo, e o histórico reproduz o status', () => {
  it('qualquer sequência de decisões e novas tentativas respeita as regras e o histórico fecha', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(stepArb, { minLength: 1, maxLength: 12 }), async (steps) => {
        const u3 = buildU3({ limits: { sessionPerAccountHour: 1_000, retryPerAccountHour: 1_000 } });
        u3.clock.current = new Date(START);
        const { id } = u3.store.seedAccount();
        let model: AccountStatus = 'AGUARDANDO_VALIDACAO';
        let retries = 0;
        let declinedAt: number | null = null;
        let counter = 0;

        for (const step of steps) {
          if (step.kind === 'decision') {
            const session =
              u3.store
                .sessionsOf(id)
                .find((s) => ['ABERTA', 'SDK_CONCLUIDO', 'EM_ANALISE'].includes(s.status)) ??
              (model === 'AGUARDANDO_VALIDACAO' ? await openSession(u3, id) : u3.store.sessionsOf(id).at(-1));
            if (!session) continue;
            counter += 1;
            const target = decisionToStatus(step.decision);
            const verdict = evaluateTransition(model, target, 'DECISION');
            await u3.decisions.apply({
              eventId: `e-${counter}`,
              source: 'webhook',
              sessionId: session.id,
              accountId: id,
              providerStatus: 'x',
              outcome: { kind: 'DECISION', decision: step.decision },
            });
            if (verdict === 'CHANGE') {
              model = target;
              if (target === 'NEGADA') declinedAt = u3.clock.now().getTime();
            }
          } else {
            u3.clock.advance(step.waitDays * DAY);
            const available =
              declinedAt === null ? null : retryAvailableAt(new Date(declinedAt), { months: 3 }).getTime();
            const allowed =
              model === 'NEGADA' &&
              retries < 3 &&
              available !== null &&
              u3.clock.now().getTime() >= available;
            const outcome = await u3.accounts.requestKycRetry(id).then(
              () => 'ok',
              () => 'refused',
            );
            expect(outcome).toBe(allowed ? 'ok' : 'refused');
            if (allowed) {
              model = 'AGUARDANDO_VALIDACAO';
              retries += 1;
            }
          }
          const account = u3.store.account(id);
          expect(account.status).toBe(model);
          expect(account.retryCount).toBe(retries);
          expect(account.retryCount).toBeLessThanOrEqual(3);
        }

        // O histórico reproduz o status atual, e cada linha parte de onde a anterior terminou.
        const history = u3.store.state.history.filter((h) => h.accountId === id);
        let replay: AccountStatus = 'AGUARDANDO_VALIDACAO';
        for (const row of history) {
          expect(row.from).toBe(replay);
          replay = row.to;
        }
        expect(replay).toBe(u3.store.account(id).status);
        // APROVADA é final: nada sai dela.
        expect(history.filter((h) => h.from === 'APROVADA')).toHaveLength(0);
        // Cada saída de NEGADA é uma nova tentativa.
        for (const row of history.filter((h) => h.from === 'NEGADA'))
          expect(row.origin).toBe('nova_tentativa');
      }),
    );
  });

  it('só um conjunto fechado de transições é aceito', () => {
    fc.assert(
      fc.property(statusArb, statusArb, (from, to) => {
        const result = evaluateTransition(from, to, 'DECISION');
        if (from === to) expect(result).toBe('NO_CHANGE');
        if (from === 'APROVADA' && from !== to) expect(result).toBe('INVALID');
        if (from === 'NEGADA' && from !== to) expect(result).toBe('INVALID');
        if (to === 'AGUARDANDO_VALIDACAO' && from !== to) expect(result).toBe('INVALID');
        expect(evaluateTransition(from, to, 'RETRY')).toBe(
          from === 'NEGADA' && to === 'AGUARDANDO_VALIDACAO' ? 'CHANGE' : 'INVALID',
        );
      }),
    );
  });
});

describe('PBT-04: idempotência', () => {
  it('o mesmo evento aplicado duas vezes deixa o mesmo estado que uma vez só', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(decisionArb, { minLength: 1, maxLength: 5 }),
        fc.integer({ min: 1, max: 3 }),
        async (decisions, times) => {
          const once = buildU3();
          const many = buildU3();
          const run = async (u3: ReturnType<typeof buildU3>, repeat: number) => {
            const { id } = u3.store.seedAccount({ id: '11111111-1111-4111-8111-111111111111' });
            const session = await openSession(u3, id);
            for (const [index, decision] of decisions.entries()) {
              for (let i = 0; i < repeat; i += 1) {
                await u3.decisions.apply({
                  eventId: `e-${index}`,
                  source: 'webhook',
                  sessionId: session.id,
                  accountId: id,
                  providerStatus: 's',
                  outcome: { kind: 'DECISION', decision },
                });
              }
            }
            return {
              status: u3.store.account(id).status,
              history: u3.store.state.history.map((h) => [h.from, h.to]),
              outbox: u3.store.state.outbox.map((o) => o.payload),
            };
          };
          const a = await run(once, 1);
          const b = await run(many, times);
          expect(b.status).toBe(a.status);
          expect(b.history).toEqual(a.history);
          expect(b.outbox.length).toBe(a.outbox.length);
        },
      ),
    );
  });

  it('o webhook e a consulta com o mesmo resultado geram uma só mudança, em qualquer ordem', async () => {
    await fc.assert(
      fc.asyncProperty(decisionArb, fc.boolean(), async (decision, webhookFirst) => {
        const u3 = buildU3();
        const { id } = u3.store.seedAccount();
        const session = await openSession(u3, id);
        const base = {
          sessionId: session.id,
          accountId: id,
          providerStatus: 's',
          outcome: { kind: 'DECISION' as const, decision },
        };
        const hook = () => u3.decisions.apply({ ...base, eventId: 'wh', source: 'webhook' });
        const poll = () => u3.decisions.apply({ ...base, eventId: 'poll:s:s', source: 'consulta_periodica' });
        if (webhookFirst) {
          await hook();
          await poll();
        } else {
          await poll();
          await hook();
        }
        expect(u3.store.state.history).toHaveLength(1);
        expect(u3.store.state.outbox).toHaveLength(1);
        expect(u3.store.account(id).status).toBe(decisionToStatus(decision));
      }),
    );
  });
});

describe('PBT-05: mapa do mock e soma de meses', () => {
  it('todo CPF termina em exatamente um resultado, e o último dígito decide', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[0-9]{10}$/), fc.integer({ min: 0, max: 9 }), (prefix, digit) => {
        const policy = mockPolicyForCpf(`${prefix}${digit}`);
        expect(['APPROVED', 'DECLINED', 'IN_REVIEW']).toContain(policy.initial);
        expect(['APPROVED', 'DECLINED']).toContain(policy.final);
        expect(policy).toEqual(mockPolicyForCpf(`${prefix.split('').reverse().join('')}${digit}`));
        if (digit <= 4) expect(policy).toEqual({ initial: 'APPROVED', final: 'APPROVED' });
        else if (digit <= 7) expect(policy).toEqual({ initial: 'DECLINED', final: 'DECLINED' });
        else expect(policy.initial).toBe('IN_REVIEW');
      }),
    );
  });

  it('somar meses mantém o horário, acerta o mês e nunca passa do fim do mês', () => {
    fc.assert(
      fc.property(dateArb, fc.integer({ min: 0, max: 48 }), (date, months) => {
        const result = addCalendarMonthsUtc(date, months);
        const expectedIndex = date.getUTCFullYear() * 12 + date.getUTCMonth() + months;
        expect(result.getUTCFullYear() * 12 + result.getUTCMonth()).toBe(expectedIndex);
        expect(result.getUTCDate()).toBeLessThanOrEqual(date.getUTCDate());
        expect(result.getTime() % DAY).toBe(date.getTime() % DAY);
        expect(result.getTime()).toBeGreaterThanOrEqual(date.getTime());
        // Ou o dia se mantém, ou é o último dia do mês de destino.
        const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
        expect(result.getUTCDate() === date.getUTCDate() || result.getUTCDate() === lastDay).toBe(true);
      }),
    );
  });

  it('somar mais meses nunca volta no tempo', () => {
    fc.assert(
      fc.property(dateArb, fc.integer({ min: 0, max: 24 }), fc.integer({ min: 0, max: 24 }), (date, a, b) => {
        expect(addCalendarMonthsUtc(date, a + b).getTime()).toBeGreaterThanOrEqual(
          addCalendarMonthsUtc(date, a).getTime(),
        );
      }),
    );
  });
});

describe('PBT-03: tentativas', () => {
  it('o contador nunca passa de 3 e nenhuma tentativa acontece antes do prazo', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 0, max: 120 }), { minLength: 1, maxLength: 15 }),
        async (waits) => {
          const u3 = buildU3({ limits: { retryPerAccountHour: 1_000 } });
          u3.clock.current = new Date(START);
          const { id } = u3.store.seedAccount({ status: 'NEGADA' });
          u3.store.seedHistory({
            accountId: id,
            from: 'AGUARDANDO_VALIDACAO',
            to: 'NEGADA',
            origin: 'webhook',
            occurredAt: u3.clock.now(),
          });
          for (const wait of waits) {
            u3.clock.advance(wait * DAY);
            const declinedAt = (await u3.store.lastDeclinedAt(id)) as Date;
            const before = u3.store.account(id).retryCount;
            const result = await u3.accounts.requestKycRetry(id).then(
              () => 'ok',
              (error: { code?: string }) => error.code ?? 'error',
            );
            if (result === 'ok') {
              expect(u3.clock.now().getTime()).toBeGreaterThanOrEqual(
                retryAvailableAt(declinedAt, { months: 3 }).getTime(),
              );
              expect(before).toBeLessThan(3);
              // A pessoa volta a ser negada para poder tentar de novo.
              u3.store.account(id).status = 'NEGADA';
              u3.store.seedHistory({
                accountId: id,
                from: 'AGUARDANDO_VALIDACAO',
                to: 'NEGADA',
                origin: 'webhook',
                occurredAt: u3.clock.now(),
              });
            } else {
              expect(u3.store.account(id).retryCount).toBe(before);
            }
            expect(u3.store.account(id).retryCount).toBeLessThanOrEqual(3);
          }
        },
      ),
    );
  });
});

describe('PBT-02: assinatura do webhook', () => {
  const SECRET = 'whsec_property_0123456789abcdef0123456789';
  const jsonArb = fc.dictionary(
    fc.string({ minLength: 1, maxLength: 8 }),
    fc.oneof(
      fc.string({ maxLength: 20 }),
      fc.integer(),
      fc.boolean(),
      fc.constant(null),
      fc.array(fc.integer(), { maxLength: 3 }),
      fc.dictionary(fc.string({ minLength: 1, maxLength: 5 }), fc.string({ maxLength: 8 }), { maxKeys: 3 }),
    ),
    { maxKeys: 6 },
  );
  const envelope = {
    webhook_type: 'status.updated',
    event_id: 'e1',
    session_id: 's1',
    status: 'Approved',
  };
  const NOW = new Date('2026-12-10T12:00:00.000Z');

  const shuffleKeys = (value: unknown, seed: number): unknown => {
    if (Array.isArray(value)) return value.map((item) => shuffleKeys(item, seed));
    if (value && typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>);
      entries.sort((a, b) => ((a[0].length * 31 + seed) % 7) - ((b[0].length * 31 + seed) % 7));
      return Object.fromEntries(entries.map(([key, item]) => [key, shuffleKeys(item, seed)]));
    }
    return value;
  };

  const verify = (raw: string, headers: Record<string, string>) =>
    verifyDiditWebhook({
      rawBody: Buffer.from(raw),
      headers: { 'x-timestamp': String(Math.floor(NOW.getTime() / 1000)), ...headers },
      now: NOW,
      secret: SECRET,
    });

  it('ida e volta: o que foi assinado com o JSON canônico é aceito, em qualquer ordem de chaves e espaçamento', () => {
    fc.assert(
      fc.property(jsonArb, fc.integer({ min: 0, max: 6 }), fc.boolean(), (extra, seed, pretty) => {
        const body = { ...extra, ...envelope };
        const signature = createHmac('sha256', SECRET).update(canonicalJson(body)).digest('hex');
        const sent = shuffleKeys(body, seed);
        const raw = pretty ? JSON.stringify(sent, null, 2) : JSON.stringify(sent);
        expect(verify(raw, { 'x-signature-v2': signature }).ok).toBe(true);
      }),
    );
  });

  it('qualquer alteração de um caractere do corpo invalida a assinatura sobre os bytes', () => {
    fc.assert(
      fc.property(jsonArb, fc.nat(), fc.integer({ min: 1, max: 255 }), (extra, position, delta) => {
        const raw = JSON.stringify({ ...extra, ...envelope });
        const signature = createHmac('sha256', SECRET).update(raw).digest('hex');
        const index = position % raw.length;
        const code = (raw.charCodeAt(index) + delta) % 0x2fff;
        const changed = raw.slice(0, index) + String.fromCharCode(code) + raw.slice(index + 1);
        fc.pre(changed !== raw);
        expect(verify(changed, { 'x-signature': signature }).ok).toBe(false);
        expect(verify(raw, { 'x-signature': signature }).ok).toBe(true);
      }),
    );
  });

  it('o JSON canônico não depende da ordem das chaves e reproduz o mesmo valor', () => {
    fc.assert(
      fc.property(jsonArb, fc.integer({ min: 0, max: 6 }), (value, seed) => {
        expect(canonicalJson(shuffleKeys(value, seed))).toBe(canonicalJson(value));
        expect(JSON.parse(canonicalJson(value))).toEqual(JSON.parse(JSON.stringify(value)));
      }),
    );
  });
});

describe('o próximo passo é uma função total', () => {
  it('todo estado válido leva a um passo conhecido, e só a conta negada sem negação falha', () => {
    fc.assert(
      fc.property(
        statusArb,
        fc.integer({ min: 0, max: 4 }),
        dateArb,
        fc.option(dateArb, { nil: null }),
        fc.option(
          fc.record({
            status: fc.constantFrom<'ABERTA' | 'SDK_CONCLUIDO' | 'EM_ANALISE'>(
              'ABERTA',
              'SDK_CONCLUIDO',
              'EM_ANALISE',
            ),
            pollStoppedAt: fc.option(dateArb, { nil: null }),
          }),
          { nil: null },
        ),
        (status, retryCount, now, declinedAt, activeSession) => {
          const input = {
            status,
            retryCount,
            maxRetries: 3,
            now,
            declinedAt,
            retryWait: { months: 3 },
            activeSession,
          };
          const mustFail = status === 'NEGADA' && retryCount < 3 && declinedAt === null;
          if (mustFail) {
            expect(() => deriveNextStep(input)).toThrow(AccountInvariantError);
            return;
          }
          const result = deriveNextStep(input);
          expect(NEXT_STEPS).toContain(result.nextStep);
          expect(result.nextStep === 'DECLINED_RETRY_LATER').toBe(result.retryAvailableAt !== undefined);
          if (result.resultDelayed) expect(status).toBe('AGUARDANDO_VALIDACAO');
        },
      ),
    );
  });
});
