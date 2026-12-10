import fc from 'fast-check';
import { firstName } from '../../src/modules/account/domain/first-name';
import { ApiError } from '../../src/platform/http/problem';
import {
  FAILURES_PER_LEVEL,
  MAX_LEVEL,
  MAX_LOCK_MS,
  emptyLockout,
  lockDuration,
  reserveAttempt,
  settleSuccess,
  type LockoutState,
} from '../../src/modules/auth/domain/lockout';
import { MemoryLockouts, CPF_A, CPF_UNKNOWN, PASSWORD, buildU4 } from '../support/u4-memory';

const T0 = new Date('2026-12-10T12:00:00.000Z').getTime();

describe('PBT-05 e PBT-03: escada do bloqueio', () => {
  it('a duração nunca diminui com o nível, nunca passa de 24 h e dobra até o teto', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 30 }), (level) => {
        expect(lockDuration(level + 1)).toBeGreaterThanOrEqual(lockDuration(level));
        expect(lockDuration(level)).toBeLessThanOrEqual(MAX_LOCK_MS);
        expect(lockDuration(level)).toBeGreaterThan(0);
        if (lockDuration(level) < MAX_LOCK_MS && level < MAX_LEVEL) {
          expect(lockDuration(level + 1)).toBe(Math.min(2 * lockDuration(level), MAX_LOCK_MS));
        }
      }),
    );
  });
});

describe('PBT-06 e PBT-03: reserva do bloqueio contra um modelo', () => {
  /** Modelo independente: sem relógio no meio, k tentativas permitidas dão o nível floor(k / 3), limitado a 9. */
  it('sem decaimento, a k-ésima falha seguida bloqueia exatamente a cada 3 e o nível é floor(k / 3)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 60 }), (attempts) => {
        let state: LockoutState = emptyLockout();
        let now = T0;
        let allowed = 0;
        for (let i = 0; i < attempts; i += 1) {
          const result = reserveAttempt(state, new Date(now));
          expect(result.decision).toBe('ALLOW');
          if (result.decision !== 'ALLOW') return;
          allowed += 1;
          state = result.state;
          expect(result.locked).toBe(allowed % FAILURES_PER_LEVEL === 0);
          expect(state.consecutiveFailures).toBe(allowed % FAILURES_PER_LEVEL);
          expect(state.level).toBe(Math.min(Math.floor(allowed / FAILURES_PER_LEVEL), MAX_LEVEL));
          if (result.locked) {
            expect(state.lockedUntil!.getTime() - now).toBe(lockDuration(state.level));
            // Durante o bloqueio nenhuma tentativa passa e nada é contado.
            const refused = reserveAttempt(state, new Date(now + 1));
            expect(refused.decision).toBe('LOCKED');
            now = state.lockedUntil!.getTime();
          }
        }
      }),
    );
  });

  it('qualquer sequência de erros e de passagem do tempo mantém os invariantes, e o sucesso sempre volta ao início', () => {
    const op = fc.oneof(
      fc.record({ kind: fc.constant('fail' as const), waitMs: fc.integer({ min: 0, max: 40 * 3_600_000 }) }),
      fc.record({ kind: fc.constant('success' as const), waitMs: fc.integer({ min: 0, max: 3_600_000 }) }),
    );
    fc.assert(
      fc.property(fc.array(op, { minLength: 1, maxLength: 40 }), (ops) => {
        let state: LockoutState = emptyLockout();
        let now = T0;
        for (const step of ops) {
          now += step.waitMs;
          if (step.kind === 'success') {
            state = settleSuccess();
            expect(state).toEqual(emptyLockout());
            // Depois do reset, dois erros nunca bloqueiam.
            const one = reserveAttempt(state, new Date(now));
            const two = one.decision === 'ALLOW' ? reserveAttempt(one.state, new Date(now)) : one;
            expect(two.decision).toBe('ALLOW');
            if (two.decision === 'ALLOW') expect(two.locked).toBe(false);
            continue;
          }
          const result = reserveAttempt(state, new Date(now));
          if (result.decision === 'LOCKED') {
            expect(result.retryAt.getTime()).toBeGreaterThan(now);
            expect(result.retryAt.getTime() - now).toBeLessThanOrEqual(MAX_LOCK_MS);
            continue;
          }
          state = result.state;
          expect(state.consecutiveFailures).toBeGreaterThanOrEqual(0);
          expect(state.consecutiveFailures).toBeLessThan(FAILURES_PER_LEVEL);
          expect(state.level).toBeGreaterThanOrEqual(0);
          expect(state.level).toBeLessThanOrEqual(MAX_LEVEL);
          if (state.lockedUntil && state.lockedUntil.getTime() > now) {
            expect(state.level).toBeGreaterThanOrEqual(1);
            expect(state.lockedUntil.getTime() - now).toBeLessThanOrEqual(MAX_LOCK_MS);
          }
        }
      }),
    );
  });
});

describe('PBT-04: reservas concorrentes', () => {
  it('N reservas ao mesmo tempo deixam passar exatamente min(N, 3) e bloqueiam o resto', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 25 }), async (parallel) => {
        const repository = new MemoryLockouts();
        const now = new Date(T0);
        const outcomes = await Promise.all(
          Array.from({ length: parallel }, () => repository.reserve('k', now)),
        );
        const allowed = outcomes.filter((o) => o.result.decision === 'ALLOW').length;
        expect(allowed).toBe(Math.min(parallel, FAILURES_PER_LEVEL));
        const state = repository.rows.get('k')!;
        expect(state.level).toBe(parallel >= FAILURES_PER_LEVEL ? 1 : 0);
        expect(outcomes.filter((o) => o.result.decision === 'ALLOW' && o.result.locked)).toHaveLength(
          parallel >= FAILURES_PER_LEVEL ? 1 : 0,
        );
      }),
    );
  });
});

describe('PBT-06: rotação e reuso do refresh token contra um modelo', () => {
  type Op = { kind: 'refresh'; pick: number } | { kind: 'wait'; ms: number };
  const opArb: fc.Arbitrary<Op> = fc.oneof(
    fc.record({ kind: fc.constant('refresh' as const), pick: fc.nat(50) }),
    fc.record({ kind: fc.constant('wait' as const), ms: fc.integer({ min: 0, max: 20_000 }) }),
  );

  it('cada renovação concorda com o modelo (dentro da tolerância, entre 10 e 12 s e depois dos 12 s)', async () => {
    const u4 = await buildU4();
    let counter = 0;
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { minLength: 1, maxLength: 25 }), async (ops) => {
        counter += 1;
        const cpf = counter === 1 ? CPF_A : undefined;
        const account = await u4.addAccount({
          cpf: cpf ?? `${counter}`.padStart(11, '0'),
          id: crypto.randomUUID(),
        });
        const first = await u4.identity.authenticate(account.id, PASSWORD);
        await u4.sessions.issue(account.id, first!);
        const tokens = [{ value: first!.refreshToken, replacedAt: null as number | null }];
        let familyRevoked = false;
        let now = u4.clock.now().getTime();
        for (const op of ops) {
          if (op.kind === 'wait') {
            u4.clock.advance(op.ms);
            now += op.ms;
            continue;
          }
          const token = tokens[op.pick % tokens.length]!;
          const outcome = await u4.sessions.refresh(token.value).then(
            (renewed) => ({ ok: true as const, renewed }),
            (error: unknown) => ({ ok: false as const, code: (error as ApiError).code }),
          );
          if (familyRevoked) {
            expect(outcome).toEqual({ ok: false, code: 'INVALID_REFRESH_TOKEN' });
            continue;
          }
          if (token.replacedAt === null) {
            expect(outcome.ok).toBe(true);
            token.replacedAt = now;
            if (outcome.ok) tokens.push({ value: outcome.renewed.refreshToken, replacedAt: null });
            continue;
          }
          const gap = now - token.replacedAt;
          if (gap <= 10_000) {
            expect(outcome.ok).toBe(true);
            if (outcome.ok) tokens.push({ value: outcome.renewed.refreshToken, replacedAt: null });
          } else if (gap <= 12_000) {
            expect(outcome).toEqual({ ok: false, code: 'INVALID_REFRESH_TOKEN' });
          } else {
            expect(outcome).toEqual({ ok: false, code: 'INVALID_REFRESH_TOKEN' });
            familyRevoked = true;
          }
        }
      }),
      { numRuns: 40 },
    );
  });
});

describe('PBT-02: a resposta não revela se o CPF existe', () => {
  it('para qualquer senha errada, CPF com e sem conta recebem a mesma resposta, e o mesmo bloqueio', async () => {
    const u4 = await buildU4({ failureMinMs: 0 });
    await u4.addAccount();
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 128 }).filter((p) => p !== PASSWORD),
        async (password) => {
          // Cada rodada usa uma origem nova, para os limites por IP nunca interferirem.
          const origin = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.1`;
          const outcome = async (cpf: string) =>
            u4.login.login({ cpf, password, origin }).then(
              () => ({ code: 'OK' }),
              (error: ApiError) => ({
                status: error.status,
                code: error.code,
                title: error.title,
                detail: error.detail,
              }),
            );
          const known = await outcome(CPF_A);
          const unknown = await outcome(CPF_UNKNOWN);
          expect(unknown).toEqual(known);
          // Zera os dois, para a próxima rodada começar sem bloqueio.
          u4.lockouts.rows.clear();
        },
      ),
      { numRuns: 25 },
    );
  });
});

describe('primeiro nome', () => {
  it('é sempre uma palavra sem espaços, prefixo do nome sem espaços nas pontas, ou nulo', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (name) => {
        const result = firstName(name);
        if (result === null) {
          expect(name.trim()).toBe('');
        } else {
          expect(/\s/.test(result)).toBe(false);
          expect(name.trim().startsWith(result)).toBe(true);
          expect(result.length).toBeGreaterThan(0);
        }
      }),
    );
  });
});
