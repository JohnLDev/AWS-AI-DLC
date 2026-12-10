import fc from 'fast-check';
import { ApiError } from '../../src/platform/http/problem';
import { HOUR_MS, RateLimiter, windowStartOf } from '../../src/platform/rate-limit/limiter';
import { MemoryRateLimitStore } from '../../src/platform/rate-limit/repository';
import {
  PHONE_CODE,
  applyVerification,
  nextAllowedRequest,
  type PhoneCodeRecord,
  type VerifyOutcome,
} from '../../src/modules/registration/domain/phone-code';
import {
  canonicalRecordJson,
  computeRecordHash,
  parseCanonicalRecord,
  sealRecord,
  verifyRecord,
  type ConsentRecord,
} from '../../src/modules/consent/domain/record';
import {
  currentStep,
  missingSteps,
  type Draft,
  type DraftStep,
} from '../../src/modules/registration/domain/draft';
import { memoryLogger } from '../helpers';

const T0 = new Date('2026-12-10T12:00:00.000Z').getTime();

// ---------------------------------------------------------------------------------------------
// Ciclo de vida do código do celular contra um modelo (PBT-06)
// ---------------------------------------------------------------------------------------------

interface CodeModel {
  now: number;
  attempts: number;
  status: 'ACTIVE' | 'CONSUMED' | 'INVALIDATED';
}
interface CodeReal {
  record: PhoneCodeRecord;
}

function expectedOutcome(m: CodeModel, correct: boolean): VerifyOutcome {
  if (m.status !== 'ACTIVE') return { kind: 'NO_ACTIVE_CODE' };
  if (m.now >= T0 + PHONE_CODE.ttlMs) return { kind: 'EXPIRED' };
  if (correct) return { kind: 'OK' };
  if (m.attempts + 1 >= PHONE_CODE.maxAttempts) return { kind: 'TOO_MANY_ATTEMPTS' };
  return { kind: 'WRONG_CODE', attemptsLeft: PHONE_CODE.maxAttempts - m.attempts - 1 };
}

class VerifyCommand implements fc.Command<CodeModel, CodeReal> {
  constructor(readonly correct: boolean) {}
  check() {
    return true;
  }
  run(m: CodeModel, r: CodeReal) {
    const expected = expectedOutcome(m, this.correct);
    const { outcome, next } = applyVerification(r.record, this.correct, new Date(m.now));
    expect(outcome).toEqual(expected);
    if (next) r.record = next;
    if (expected.kind === 'OK') m.status = 'CONSUMED';
    if (expected.kind === 'WRONG_CODE') m.attempts += 1;
    if (expected.kind === 'TOO_MANY_ATTEMPTS') {
      m.attempts += 1;
      m.status = 'INVALIDATED';
    }
    // Invariantes: nunca passa de 5 tentativas e o estado do registro bate com o do modelo.
    expect(r.record.attempts).toBe(m.attempts);
    expect(r.record.attempts).toBeLessThanOrEqual(PHONE_CODE.maxAttempts);
    expect(r.record.consumedAt !== null).toBe(m.status === 'CONSUMED');
    expect(r.record.invalidatedAt !== null).toBe(m.status === 'INVALIDATED');
  }
  toString() {
    return `verify(${this.correct ? 'right' : 'wrong'})`;
  }
}

class AdvanceCommand implements fc.Command<CodeModel, CodeReal> {
  constructor(readonly ms: number) {}
  check() {
    return true;
  }
  run(m: CodeModel) {
    m.now += this.ms;
  }
  toString() {
    return `advance(${this.ms})`;
  }
}

describe('código do celular contra o modelo (PBT-06)', () => {
  it('qualquer sequência de tentativas e de tempo segue o modelo de R-PHN-04', () => {
    const commands = [
      fc.boolean().map((correct) => new VerifyCommand(correct)),
      fc.integer({ min: 0, max: 4 * 60 * 1000 }).map((ms) => new AdvanceCommand(ms)),
    ];
    fc.assert(
      fc.property(fc.commands(commands, { maxCommands: 30 }), (cmds) => {
        const record: PhoneCodeRecord = {
          id: 'c1',
          draftId: 'd1',
          phone: '+5511912345678',
          codeHash: 'x',
          attempts: 0,
          expiresAt: new Date(T0 + PHONE_CODE.ttlMs),
          consumedAt: null,
          invalidatedAt: null,
          createdAt: new Date(T0),
        };
        fc.modelRun(
          () => ({ model: { now: T0, attempts: 0, status: 'ACTIVE' as const }, real: { record } }),
          cmds,
        );
      }),
    );
  });

  it('o próximo pedido permitido é sempre no futuro, e null só quando nenhum limite foi atingido (R-PHN-05)', () => {
    fc.assert(
      fc.property(
        fc.option(fc.integer({ min: 0, max: 2 * 60 * 1000 }), { nil: null }),
        fc.integer({ min: 0, max: 8 }),
        fc.integer({ min: 0, max: 15 }),
        fc.integer({ min: 1, max: HOUR_MS - 1 }),
        fc.integer({ min: 1, max: 24 * HOUR_MS - 1 }),
        (lastAgo, perPhone, perDraft, oldestPhoneAgo, oldestDraftAgo) => {
          const now = new Date(T0);
          const result = nextAllowedRequest({
            now,
            lastCreatedAt: lastAgo === null ? null : new Date(T0 - lastAgo),
            sentToPhoneLastHour: perPhone,
            sentForDraftLastDay: perDraft,
            oldestToPhoneLastHour: perPhone ? new Date(T0 - oldestPhoneAgo) : null,
            oldestForDraftLastDay: perDraft ? new Date(T0 - oldestDraftAgo) : null,
          });
          const blocked =
            (lastAgo !== null && lastAgo < PHONE_CODE.resendIntervalMs) ||
            perPhone >= PHONE_CODE.perPhonePerHour ||
            perDraft >= PHONE_CODE.perDraftPerDay;
          expect(result !== null).toBe(blocked);
          if (result) expect(result.getTime()).toBeGreaterThan(T0);
        },
      ),
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Limitador nunca passa do limite (PBT-06)
// ---------------------------------------------------------------------------------------------

const callArb = fc.record({
  subject: fc.integer({ min: 0, max: 3 }),
  advanceMs: fc.integer({ min: 0, max: 20 * 60 * 1000 }),
});

async function accepted(fn: () => Promise<void>): Promise<boolean> {
  try {
    await fn();
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.status === 429) return false;
    throw error;
  }
}

describe('limitador de taxa (PBT-06)', () => {
  it('por assunto e janela, aceita exatamente min(limite, chamadas)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 5 }),
        fc.array(callArb, { maxLength: 40 }),
        async (limit, calls) => {
          let now = T0;
          const limiter = new RateLimiter(
            new MemoryRateLimitStore(),
            'pepper',
            memoryLogger().logger,
            () => new Date(now),
          );
          const rule = { name: 'test', limit, windowMs: HOUR_MS };
          const seen = new Map<string, { calls: number; accepted: number }>();
          for (const call of calls) {
            now += call.advanceMs;
            const key = `${call.subject}|${windowStartOf(new Date(now), HOUR_MS).getTime()}`;
            const entry = seen.get(key) ?? { calls: 0, accepted: 0 };
            entry.calls += 1;
            if (await accepted(() => limiter.consume(rule, String(call.subject)))) entry.accepted += 1;
            seen.set(key, entry);
          }
          for (const entry of seen.values()) expect(entry.accepted).toBe(Math.min(limit, entry.calls));
        },
      ),
    );
  });

  it('itens distintos por grupo: no máximo o limite; repetir um item aceito não gasta, e um recusado continua recusado', async () => {
    const distinctArb = fc.record({
      group: fc.integer({ min: 0, max: 1 }),
      item: fc.integer({ min: 0, max: 6 }),
      advanceMs: fc.integer({ min: 0, max: 15 * 60 * 1000 }),
    });
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 4 }),
        fc.array(distinctArb, { maxLength: 40 }),
        async (limit, calls) => {
          let now = T0;
          const limiter = new RateLimiter(
            new MemoryRateLimitStore(),
            'pepper',
            memoryLogger().logger,
            () => new Date(now),
          );
          const rule = { name: 'cpf', limit, windowMs: HOUR_MS };
          const acceptedItems = new Map<string, Set<number>>();
          const rejectedItems = new Map<string, Set<number>>();
          for (const call of calls) {
            now += call.advanceMs;
            const key = `${call.group}|${windowStartOf(new Date(now), HOUR_MS).getTime()}`;
            const ok = await accepted(() =>
              limiter.consumeDistinct(rule, String(call.group), String(call.item)),
            );
            const okSet = acceptedItems.get(key) ?? new Set<number>();
            const noSet = rejectedItems.get(key) ?? new Set<number>();
            if (okSet.has(call.item)) expect(ok).toBe(true);
            if (noSet.has(call.item)) expect(ok).toBe(false);
            (ok ? okSet : noSet).add(call.item);
            acceptedItems.set(key, okSet);
            rejectedItems.set(key, noSet);
            expect(okSet.size).toBeLessThanOrEqual(limit);
          }
        },
      ),
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Hash do registro de aceite (PBT-02, PBT-03)
// ---------------------------------------------------------------------------------------------

const hexArb = fc.stringMatching(/^[0-9a-f]{64}$/);
const instantArb = fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2040, 0, 1) });
const recordArb: fc.Arbitrary<ConsentRecord> = fc.record({
  id: fc.uuid(),
  accountId: fc.uuid(),
  documentType: fc.constantFrom('TERMS_OF_USE' as const, 'PRIVACY_POLICY' as const),
  documentVersion: fc.stringMatching(/^\d{1,2}\.\d{1,2}\.\d{1,2}$/),
  documentHash: hexArb,
  acceptedAt: instantArb.map((ms) => new Date(ms).toISOString()),
});

describe('hash do registro de aceite (PBT-02, PBT-03)', () => {
  it('ida e volta: o JSON canônico volta ao mesmo registro', () => {
    fc.assert(
      fc.property(recordArb, (record) => {
        expect(parseCanonicalRecord(canonicalRecordJson(record))).toEqual(record);
      }),
    );
  });

  it('determinismo: a ordem das chaves e a forma do horário não mudam o hash', () => {
    fc.assert(
      fc.property(recordArb, (record) => {
        const shuffled = Object.fromEntries(Object.entries(record).reverse()) as unknown as ConsentRecord;
        const noMillis = { ...record, acceptedAt: record.acceptedAt.replace('.000Z', 'Z') };
        expect(computeRecordHash(shuffled)).toBe(computeRecordHash(record));
        expect(computeRecordHash(noMillis)).toBe(computeRecordHash(record));
      }),
    );
  });

  it('sensibilidade: mudar qualquer campo muda o hash e a verificação falha', () => {
    const fields = [
      'id',
      'accountId',
      'documentType',
      'documentVersion',
      'documentHash',
      'acceptedAt',
    ] as const;
    fc.assert(
      fc.property(recordArb, recordArb, fc.constantFrom(...fields), (record, other, field) => {
        fc.pre(String(record[field]) !== String(other[field]));
        const sealed = sealRecord(record);
        const tampered = { ...sealed, [field]: other[field] };
        expect(computeRecordHash(tampered)).not.toBe(sealed.recordHash);
        expect(verifyRecord(tampered, 'conteúdo').recordHashMatches).toBe(false);
      }),
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Etapa do rascunho (R-DRF-06, R-ACC-01)
// ---------------------------------------------------------------------------------------------

const ORDER: DraftStep[] = ['PERSONAL_DATA', 'ADDRESS', 'PHONE', 'PHONE_CODE'];
const CURRENT = { TERMS_OF_USE: '1.0.0', PRIVACY_POLICY: '1.0.0' } as const;

const draftArb = fc
  .record({
    personal: fc.boolean(),
    address: fc.boolean(),
    phone: fc.boolean(),
    verified: fc.boolean(),
    terms: fc.constantFrom(null, '1.0.0', '0.9.0'),
    privacy: fc.constantFrom(null, '1.0.0', '0.9.0'),
  })
  .map((flags) => {
    const consents = [
      flags.terms && {
        documentType: 'TERMS_OF_USE' as const,
        documentVersion: flags.terms,
        acceptedAt: new Date(T0).toISOString(),
      },
      flags.privacy && {
        documentType: 'PRIVACY_POLICY' as const,
        documentVersion: flags.privacy,
        acceptedAt: new Date(T0).toISOString(),
      },
    ].filter((c): c is NonNullable<typeof c> => Boolean(c));
    const draft = {
      id: 'd1',
      tokenHash: 'h',
      personalData: flags.personal ? ({ cpf: '52998224725' } as Draft['personalData']) : null,
      address: flags.address ? ({ cep: '01310100' } as Draft['address']) : null,
      phone: flags.phone ? '+5511912345678' : null,
      phoneVerifiedAt: flags.verified ? new Date(T0) : null,
      consents,
      createdAt: new Date(T0),
      updatedAt: new Date(T0),
      expiresAt: new Date(T0 + HOUR_MS),
      completedAt: null,
      accountId: null,
    } satisfies Draft;
    return { flags, draft };
  });

describe('etapa do rascunho (propriedade)', () => {
  it('a etapa atual é a primeira incompleta, na ordem do cadastro; sem pendências, é a senha', () => {
    fc.assert(
      fc.property(draftArb, ({ flags, draft }) => {
        const done = [flags.personal, flags.address, flags.phone, flags.verified];
        const firstMissing = done.indexOf(false);
        expect(currentStep(draft, CURRENT)).toBe(firstMissing === -1 ? 'PASSWORD' : ORDER[firstMissing]);
      }),
    );
  });

  it('não falta nada só com todas as etapas e os aceites das versões vigentes', () => {
    fc.assert(
      fc.property(draftArb, ({ flags, draft }) => {
        const complete =
          flags.personal &&
          flags.address &&
          flags.phone &&
          flags.verified &&
          flags.terms === '1.0.0' &&
          flags.privacy === '1.0.0';
        expect(missingSteps(draft, CURRENT).length === 0).toBe(complete);
        expect(missingSteps(draft, CURRENT).includes('CONSENTS')).toBe(
          !(flags.terms === '1.0.0' && flags.privacy === '1.0.0'),
        );
      }),
    );
  });
});
