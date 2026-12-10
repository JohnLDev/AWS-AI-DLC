import { randomUUID } from 'node:crypto';
import type { AccountStatus } from '@kyc/shared';
import { createHttpApp } from '../../src/platform/http/app';
import { clientIpMiddleware } from '../../src/platform/http/client-ip';
import { RateLimiter } from '../../src/platform/rate-limit/limiter';
import { MemoryRateLimitStore } from '../../src/platform/rate-limit/repository';
import { authMetrics } from '../../src/platform/observability/auth-metrics';
import { LogSampler } from '../../src/platform/observability/log-sampler';
import type { Timer } from '../../src/platform/timing/min-duration';
import { homeRoutes } from '../../src/modules/account/adapters/http/home-routes';
import { HomeService } from '../../src/modules/account/application/home-service';
import { authRoutes } from '../../src/modules/auth/adapters/http/routes';
import { jwtAuthenticator } from '../../src/modules/auth/adapters/http/authenticators';
import { MockIdentityProvider } from '../../src/modules/auth/adapters/external/mock-identity-provider';
import { LoginService } from '../../src/modules/auth/application/login-service';
import type {
  LockoutRepository,
  NewTokenRow,
  ReservationOutcome,
  TokenFamilyRepository,
  TokenFamilyRow,
} from '../../src/modules/auth/application/ports';
import { SessionService } from '../../src/modules/auth/application/session-service';
import { cpfKeyOf } from '../../src/modules/auth/domain/cpf-key';
import {
  DECAY_MS,
  emptyLockout,
  releaseReservation,
  reserveAttempt,
  type LockoutState,
} from '../../src/modules/auth/domain/lockout';
import { memoryLogger, TEST_RATE_PEPPER } from '../helpers';
import { MutableClock } from './memory';

/** Bloqueio em memória. Cada operação é atômica, como o `FOR UPDATE` do PostgreSQL (uma por vez). */
export class MemoryLockouts implements LockoutRepository {
  readonly rows = new Map<string, LockoutState>();
  private queue: Promise<unknown> = Promise.resolve();

  private serial<T>(work: () => T): Promise<T> {
    const turn = this.queue.then(work);
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  reserve(cpfKey: string, now: Date): Promise<ReservationOutcome> {
    return this.serial(() => {
      const before = this.rows.get(cpfKey) ?? emptyLockout();
      const result = reserveAttempt(before, now);
      if (result.decision === 'ALLOW') this.rows.set(cpfKey, result.state);
      else if (!this.rows.has(cpfKey)) this.rows.set(cpfKey, before);
      return { result, before };
    });
  }

  settleSuccess(cpfKey: string): Promise<void> {
    return this.serial(() => void this.rows.delete(cpfKey));
  }

  release(cpfKey: string, before: LockoutState, reserved: LockoutState): Promise<void> {
    return this.serial(() => {
      const current = this.rows.get(cpfKey);
      if (!current) return;
      this.rows.set(cpfKey, releaseReservation(current, before, reserved));
    });
  }

  deleteIdle(now: Date, limit: number): Promise<number> {
    return this.serial(() => {
      let deleted = 0;
      for (const [key, state] of this.rows) {
        if (deleted >= limit) break;
        const times = [state.lastFailureAt?.getTime(), state.lockedUntil?.getTime()].filter(
          (value): value is number => value !== undefined,
        );
        const idleSince = times.length ? Math.max(...times) : 0;
        if (now.getTime() - idleSince >= DECAY_MS) {
          this.rows.delete(key);
          deleted += 1;
        }
      }
      return deleted;
    });
  }

  stateFor(pepper: string, cpf: string): LockoutState | undefined {
    return this.rows.get(cpfKeyOf(pepper, cpf));
  }
}

export class MemoryTokenFamilies implements TokenFamilyRepository {
  readonly rows = new Map<string, TokenFamilyRow>();

  async insert(row: NewTokenRow): Promise<void> {
    this.rows.set(row.tokenHash, { ...row, replacedAt: null, revokedAt: null });
  }

  async find(tokenHash: string): Promise<TokenFamilyRow | null> {
    return this.rows.get(tokenHash) ?? null;
  }

  async rotate(oldTokenHash: string, next: NewTokenRow, now: Date): Promise<void> {
    const old = this.rows.get(oldTokenHash);
    if (old && !old.replacedAt) this.rows.set(oldTokenHash, { ...old, replacedAt: now });
    if (!this.rows.has(next.tokenHash))
      this.rows.set(next.tokenHash, { ...next, replacedAt: null, revokedAt: null });
  }

  async revokeFamily(familyId: string, now: Date): Promise<number> {
    let count = 0;
    for (const [hash, row] of this.rows) {
      if (row.familyId === familyId && !row.revokedAt) {
        this.rows.set(hash, { ...row, revokedAt: now });
        count += 1;
      }
    }
    return count;
  }

  async deleteStale(now: Date, limit: number): Promise<number> {
    let deleted = 0;
    for (const [hash, row] of this.rows) {
      if (deleted >= limit) break;
      const old = now.getTime() - row.familyStartedAt.getTime() > 7 * 86_400_000;
      const revokedLong = row.revokedAt && now.getTime() - row.revokedAt.getTime() > 86_400_000;
      if (old || revokedLong) {
        this.rows.delete(hash);
        deleted += 1;
      }
    }
    return deleted;
  }

  rowsOfFamily(familyId: string): TokenFamilyRow[] {
    return [...this.rows.values()].filter((row) => row.familyId === familyId);
  }
}

interface FakeAccount {
  id: string;
  cpf: string;
  fullName: string;
  status: AccountStatus;
  password: string;
}

export const PASSWORD = 'cavalo azul bateria grampo';
export const CPF_A = '52998224725';
export const CPF_B = '11144477735';
export const CPF_UNKNOWN = '39053344705';

export interface BuildU4Options {
  limits?: Partial<{
    loginPerIpMinute: number;
    loginCpfDistinctPerIpHour: number;
    refreshPerIpMinute: number;
  }>;
  failureMinMs?: number;
}

/** Monta o acesso da U4 em memória, com o mock de identidade real (JWT RS256) e um app HTTP. */
export async function buildU4(options: BuildU4Options = {}) {
  const clock = new MutableClock();
  const { logger, lines, text } = memoryLogger();
  const identity = await MockIdentityProvider.create(() => clock.now().getTime());
  const accounts = new Map<string, FakeAccount>();
  const lockouts = new MemoryLockouts();
  const families = new MemoryTokenFamilies();
  const metrics = authMetrics(logger);
  const limits = {
    loginPerIpMinute: 1_000,
    loginCpfDistinctPerIpHour: 1_000,
    refreshPerIpMinute: 1_000,
    ...options.limits,
  };
  const limiter = new RateLimiter(new MemoryRateLimitStore(), TEST_RATE_PEPPER, logger, () => clock.now());
  const timer = { time: 0, slept: [] as number[] } as { time: number; slept: number[] } & Timer;
  timer.now = () => timer.time;
  timer.sleep = async (ms) => {
    timer.slept.push(ms);
    timer.time += ms;
  };
  const sessions = new SessionService({ identity, families, clock, logger, metrics });
  const accountRepo = {
    findIdByCpf: async (cpf: string) => [...accounts.values()].find((a) => a.cpf === cpf)?.id ?? null,
    findHome: async (id: string) => {
      const account = accounts.get(id);
      return account ? { status: account.status, fullName: account.fullName } : null;
    },
  };
  const authenticate = jest.spyOn(identity, 'authenticate');
  const login = new LoginService({
    lockouts,
    accounts: accountRepo,
    identity,
    sessions,
    limiter,
    pepper: TEST_RATE_PEPPER,
    clock,
    logger,
    metrics,
    sampler: new LogSampler(() => clock.now().getTime()),
    limits,
    failureMinMs: options.failureMinMs ?? 600,
    timer,
    newUnknownUsername: randomUUID,
  });
  const app = createHttpApp({
    logger,
    routes: [
      ...authRoutes({ login, sessions, limiter, refreshPerIpMinute: limits.refreshPerIpMinute }),
      ...homeRoutes(new HomeService(accountRepo)),
    ],
    authenticators: { jwt: jwtAuthenticator(identity) },
    middlewares: [clientIpMiddleware('socket')],
  });

  async function addAccount(
    input: Partial<Omit<FakeAccount, 'id'>> & { id?: string } = {},
  ): Promise<FakeAccount> {
    const account: FakeAccount = {
      id: input.id ?? randomUUID(),
      cpf: input.cpf ?? CPF_A,
      fullName: input.fullName ?? 'Ana Souza',
      status: input.status ?? 'APROVADA',
      password: input.password ?? PASSWORD,
    };
    accounts.set(account.id, account);
    await identity.createUser(account.id, account.password);
    return account;
  }

  return {
    clock,
    logger,
    lines,
    text,
    identity,
    accounts,
    lockouts,
    families,
    sessions,
    login,
    metrics,
    limiter,
    timer,
    authenticate,
    app,
    addAccount,
    lockoutOf: (cpf: string) => lockouts.stateFor(TEST_RATE_PEPPER, cpf),
  };
}

export type U4 = Awaited<ReturnType<typeof buildU4>>;
