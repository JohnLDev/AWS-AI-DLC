import { createHmac, randomUUID } from 'node:crypto';
import type { AccountStatus } from '@kyc/shared';
import { createHttpApp } from '../../src/platform/http/app';
import { clientIpMiddleware } from '../../src/platform/http/client-ip';
import { RateLimiter } from '../../src/platform/rate-limit/limiter';
import { MemoryRateLimitStore } from '../../src/platform/rate-limit/repository';
import { kycMetrics } from '../../src/platform/observability/kyc-metrics';
import { LogSampler } from '../../src/platform/observability/log-sampler';
import type { OutboxEventRecord } from '../../src/platform/outbox/types';
import type { Authenticator } from '../../src/platform/http/routes';
import type { StatusOrigin } from '../../src/modules/account/domain/account';
import type {
  AccountStatusTx,
  AccountStatusUnitOfWork,
  LockedAccount,
  StatusChange,
} from '../../src/modules/account/application/ports';
import { AccountService } from '../../src/modules/account/application/account-service';
import { accountRoutes } from '../../src/modules/account/adapters/http/routes';
import { createActiveSessionReader } from '../../src/modules/kyc/application/active-session-reader';
import { KycDecisionService } from '../../src/modules/kyc/application/decision-service';
import { KycService } from '../../src/modules/kyc/application/kyc-service';
import type {
  CreatedProviderSession,
  EventOutcome,
  KycProvider,
  KycStore,
  KycTx,
  MockReviewCandidate,
  PollCandidateQuery,
  ProcessedEvent,
  ProviderDecision,
} from '../../src/modules/kyc/application/ports';
import { KYC_RAW_BODY_ROUTES, kycRoutes } from '../../src/modules/kyc/adapters/http/routes';
import { canonicalJson } from '../../src/modules/kyc/domain/canonical-json';
import {
  isActiveSession,
  withSuperseded,
  type KycProviderName,
  type KycSession,
} from '../../src/modules/kyc/domain/session';
import { NotificationService } from '../../src/modules/notification/application/notification-service';
import type {
  PushMessage,
  PushSendResult,
  PushSender,
  PushTokenRecord,
  PushTokenRepository,
} from '../../src/modules/notification/application/ports';
import { notificationRoutes } from '../../src/modules/notification/adapters/http/routes';
import { memoryLogger, TEST_RATE_PEPPER } from '../helpers';
import { MutableClock } from './memory';

export interface MemoryAccountRow {
  id: string;
  cpf: string;
  status: AccountStatus;
  retryCount: number;
}

export interface MemoryHistoryRow {
  id: string;
  accountId: string;
  from: AccountStatus;
  to: AccountStatus;
  origin: StatusOrigin;
  eventId: string | null;
  occurredAt: Date;
}

interface State {
  accounts: Map<string, MemoryAccountRow>;
  history: MemoryHistoryRow[];
  sessions: Map<string, KycSession>;
  events: Map<string, ProcessedEvent>;
  outbox: { type: string; aggregateId: string; payload: Record<string, unknown> }[];
}

/**
 * Armazenamento em memória da U3: contas, histórico, sessões, eventos e outbox. Cada `run` é uma transação
 * simulada (um de cada vez, como as travas da conta e da sessão, e com desfazer se algo lançar erro).
 */
export class MemoryU3Store implements KycStore {
  state: State = {
    accounts: new Map(),
    history: [],
    sessions: new Map(),
    events: new Map(),
    outbox: [],
  };
  private queue: Promise<unknown> = Promise.resolve();
  /** Lança este erro no meio da próxima transação, para provar o desfazer. */
  failNext: Error | null = null;

  seedAccount(input: Partial<MemoryAccountRow> & { id?: string } = {}): MemoryAccountRow {
    const row: MemoryAccountRow = {
      id: input.id ?? randomUUID(),
      cpf: input.cpf ?? '52998224725',
      status: input.status ?? 'AGUARDANDO_VALIDACAO',
      retryCount: input.retryCount ?? 0,
    };
    this.state.accounts.set(row.id, row);
    return row;
  }

  seedHistory(row: Omit<MemoryHistoryRow, 'id' | 'eventId'> & { eventId?: string | null }): void {
    this.state.history.push({ id: randomUUID(), eventId: null, ...row });
  }

  seedSession(session: KycSession): void {
    this.state.sessions.set(session.id, session);
  }

  get outboxEvents(): OutboxEventRecord[] {
    return this.state.outbox.map((event, index) => ({
      id: `evt-${index}`,
      type: event.type,
      aggregateId: event.aggregateId,
      payload: event.payload,
      status: 'PENDENTE' as OutboxEventRecord['status'],
      attempts: 0,
      nextAttemptAt: new Date(0),
      correlationId: null,
    }));
  }

  account(id: string): MemoryAccountRow {
    const row = this.state.accounts.get(id);
    if (!row) throw new Error(`account ${id} not seeded`);
    return row;
  }

  sessionsOf(accountId: string): KycSession[] {
    return [...this.state.sessions.values()].filter((s) => s.accountId === accountId);
  }

  async run<T>(work: (tx: KycTx) => Promise<T>): Promise<T> {
    const turn = this.queue.then(() => this.execute(work));
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  private async execute<T>(work: (tx: KycTx) => Promise<T>): Promise<T> {
    const snapshot = structuredClone(this.state);
    try {
      const result = await work(this.tx());
      if (this.failNext) {
        const error = this.failNext;
        this.failNext = null;
        throw error;
      }
      return result;
    } catch (error) {
      this.state = snapshot;
      throw error;
    }
  }

  private tx(): KycTx {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    return {
      async lockAccount(accountId): Promise<LockedAccount | null> {
        const row = self.state.accounts.get(accountId);
        return row ? { id: row.id, status: row.status, retryCount: row.retryCount, cpf: row.cpf } : null;
      },
      async changeStatus(change: StatusChange) {
        const row = self.account(change.accountId);
        if (row.status !== change.from) throw new Error('account status changed concurrently');
        row.status = change.to;
        if (change.incrementRetry) row.retryCount += 1;
        self.state.history.push({
          id: change.historyId,
          accountId: change.accountId,
          from: change.from,
          to: change.to,
          origin: change.origin,
          eventId: change.eventId,
          occurredAt: change.now,
        });
        self.state.outbox.push({
          type: 'AccountStatusChanged',
          aggregateId: change.accountId,
          payload: { accountId: change.accountId, from: change.from, to: change.to },
        });
      },
      async lastDeclinedAt(accountId) {
        return self.lastDeclinedAt(accountId);
      },
      async lockSession(sessionId) {
        return self.state.sessions.get(sessionId) ?? null;
      },
      async lockActiveSession(accountId) {
        return self.sessionsOf(accountId).find(isActiveSession) ?? null;
      },
      async insertSession(session) {
        if (isActiveSession(session) && self.sessionsOf(session.accountId).some(isActiveSession)) {
          throw new Error('unique violation: one active session per account');
        }
        self.state.sessions.set(session.id, session);
      },
      async saveSession(session) {
        self.state.sessions.set(session.id, session);
      },
      async supersedeActiveSessions(accountId, now) {
        for (const session of self.sessionsOf(accountId)) {
          self.state.sessions.set(session.id, withSuperseded(session, now));
        }
      },
      async recordEvent(event) {
        if (self.state.events.has(event.eventId)) return false;
        self.state.events.set(event.eventId, event);
        return true;
      },
      async setEventOutcome(eventId, outcome: EventOutcome, sessionId) {
        const event = self.state.events.get(eventId);
        if (event) self.state.events.set(eventId, { ...event, outcome, sessionId });
      },
    };
  }

  // Leituras sem transação -------------------------------------------------------------------------------------
  async findState(id: string) {
    const row = this.state.accounts.get(id);
    return row ? { id: row.id, status: row.status, retryCount: row.retryCount } : null;
  }

  async lastDeclinedAt(accountId: string): Promise<Date | null> {
    const dates = this.state.history.filter((h) => h.accountId === accountId && h.to === 'NEGADA');
    return dates.length ? new Date(Math.max(...dates.map((h) => h.occurredAt.getTime()))) : null;
  }

  async findSessionByProviderId(provider: KycProviderName, providerSessionId: string) {
    return (
      [...this.state.sessions.values()].find(
        (s) => s.provider === provider && s.providerSessionId === providerSessionId,
      ) ?? null
    );
  }

  async findActiveSession(accountId: string) {
    return this.sessionsOf(accountId).find(isActiveSession) ?? null;
  }

  async selectPollCandidates(query: PollCandidateQuery): Promise<KycSession[]> {
    const sdkCutoff = query.now.getTime() - query.minAgeSeconds * 1000;
    const unfinishedCutoff = query.now.getTime() - query.unfinishedAfterSeconds * 1000;
    return [...this.state.sessions.values()]
      .filter((s) => {
        if (s.pollStoppedAt !== null) return false;
        if (s.status === 'SDK_CONCLUIDO') return (s.sdkFinishedAt?.getTime() ?? Infinity) <= sdkCutoff;
        if (s.status === 'ABERTA') return s.createdAt.getTime() <= unfinishedCutoff;
        if (s.status === 'EM_ANALISE') {
          return (s.lastPolledAt ?? s.inReviewAt ?? s.createdAt).getTime() <= sdkCutoff;
        }
        return false;
      })
      .sort((a, b) => (a.lastPolledAt ?? a.createdAt).getTime() - (b.lastPolledAt ?? b.createdAt).getTime())
      .slice(0, query.limit);
  }

  async selectMockReviewCandidates(input: {
    now: Date;
    delaySeconds: number;
    limit: number;
  }): Promise<MockReviewCandidate[]> {
    const cutoff = input.now.getTime() - input.delaySeconds * 1000;
    const result: MockReviewCandidate[] = [];
    for (const account of this.state.accounts.values()) {
      if (account.status !== 'EM_ANALISE') continue;
      const entries = this.state.history
        .filter((h) => h.accountId === account.id && h.to === 'EM_ANALISE')
        .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());
      const latest = entries[0];
      if (!latest || latest.origin !== 'mock' || latest.occurredAt.getTime() > cutoff) continue;
      const session = this.sessionsOf(account.id).find((s) => s.status === 'EM_ANALISE');
      if (session) result.push({ accountId: account.id, providerSessionId: session.providerSessionId });
    }
    return result.slice(0, input.limit);
  }

  async recordStandaloneEvent(event: ProcessedEvent): Promise<boolean> {
    if (this.state.events.has(event.eventId)) return false;
    this.state.events.set(event.eventId, event);
    return true;
  }

  async deleteEventsReceivedBefore(before: Date, limit: number): Promise<number> {
    const old = [...this.state.events.values()].filter((e) => e.receivedAt < before).slice(0, limit);
    for (const event of old) this.state.events.delete(event.eventId);
    return old.length;
  }
}

/** Adaptador do `AccountStatusUnitOfWork`, porque `run` da classe já pertence ao `KycStore`. */
export class MemoryAccountUnitOfWork implements AccountStatusUnitOfWork {
  constructor(private readonly store: MemoryU3Store) {}
  run<T>(work: (tx: AccountStatusTx) => Promise<T>): Promise<T> {
    return this.store.run(work);
  }
}

export class MemoryPushTokens implements PushTokenRepository {
  readonly rows = new Map<string, PushTokenRecord>();
  async upsertMovingToken(record: PushTokenRecord): Promise<void> {
    for (const [accountId, existing] of this.rows) {
      if (existing.token === record.token && accountId !== record.accountId) this.rows.delete(accountId);
    }
    this.rows.set(record.accountId, record);
  }
  async findByAccount(accountId: string) {
    return this.rows.get(accountId) ?? null;
  }
  async deleteByAccount(accountId: string) {
    this.rows.delete(accountId);
  }
}

/** Provedor de KYC controlado pelo teste. */
export class FakeKycProvider implements KycProvider {
  readonly created: { accountId: string }[] = [];
  readonly reads: string[] = [];
  nextCreateError: Error | null = null;
  readError: Error | null = null;
  decisions = new Map<string, ProviderDecision>();
  private counter = 0;

  constructor(private readonly provider: KycProviderName = 'didit') {}

  async createSession(input: { accountId: string }): Promise<CreatedProviderSession> {
    if (this.nextCreateError) {
      const error = this.nextCreateError;
      this.nextCreateError = null;
      throw error;
    }
    this.created.push(input);
    this.counter += 1;
    return {
      providerSessionId: `${this.provider === 'mock' ? 'mock' : 'ps'}-${this.counter}-${randomUUID()}`,
      sessionToken: `token-${this.counter}`,
      provider: this.provider,
    };
  }

  async getDecision(input: { providerSessionId: string }): Promise<ProviderDecision> {
    this.reads.push(input.providerSessionId);
    if (this.readError) throw this.readError;
    return (
      this.decisions.get(input.providerSessionId) ?? {
        outcome: { kind: 'PENDING' },
        providerStatus: 'In Progress',
      }
    );
  }
}

export class FakePushSender implements PushSender {
  readonly sent: { token: string; message: PushMessage }[] = [];
  result: PushSendResult = 'SENT';
  error: Error | null = null;
  async send(input: { token: string; message: PushMessage }): Promise<PushSendResult> {
    if (this.error) throw this.error;
    this.sent.push(input);
    return this.result;
  }
}

export const WEBHOOK_SECRET = 'whsec_test_0123456789abcdef0123456789abcdef';

/** Cabeçalhos de um webhook da Didit assinado (V2 sobre o JSON canônico, e a assinatura sobre os bytes brutos). */
export function signWebhook(
  payload: Record<string, unknown>,
  now: Date,
  secret = WEBHOOK_SECRET,
): { raw: string; headers: Record<string, string> } {
  const raw = JSON.stringify(payload);
  return {
    raw,
    headers: {
      'content-type': 'application/json',
      'x-timestamp': String(Math.floor(now.getTime() / 1000)),
      'x-signature-v2': createHmac('sha256', secret)
        .update(canonicalJson(JSON.parse(raw)))
        .digest('hex'),
      'x-signature': createHmac('sha256', secret).update(raw).digest('hex'),
    },
  };
}

export interface BuildU3Options {
  mockActive?: boolean;
  providerName?: KycProviderName;
  webhookSecret?: string | undefined;
  retryWait?: { months: number; seconds?: number };
  limits?: Partial<{
    sessionPerAccountHour: number;
    sdkDonePerAccountHour: number;
    webhookPerOriginMinute: number;
    accountReadPerAccountMinute: number;
    retryPerAccountHour: number;
    pushTokenPerAccountHour: number;
  }>;
}

/** Monta os serviços da U3 com tudo em memória, mais um app HTTP com autenticação de teste (`x-test-account`). */
export function buildU3(options: BuildU3Options = {}) {
  const clock = new MutableClock();
  const { logger, lines, text } = memoryLogger();
  const store = new MemoryU3Store();
  const unitOfWork = new MemoryAccountUnitOfWork(store);
  const provider = new FakeKycProvider(options.providerName ?? 'didit');
  const sender = new FakePushSender();
  const tokens = new MemoryPushTokens();
  const metrics = kycMetrics(logger);
  const limiter = new RateLimiter(new MemoryRateLimitStore(), TEST_RATE_PEPPER, logger, () => clock.now());
  const limits = {
    sessionPerAccountHour: 10,
    sdkDonePerAccountHour: 20,
    webhookPerOriginMinute: 600,
    accountReadPerAccountMinute: 120,
    retryPerAccountHour: 10,
    pushTokenPerAccountHour: 20,
    ...options.limits,
  };
  const decisions = new KycDecisionService({
    store,
    clock,
    logger,
    metrics,
    mockActive: options.mockActive ?? false,
  });
  const kyc = new KycService({
    store,
    provider,
    providerName: options.providerName ?? 'didit',
    accounts: store,
    decisions,
    limiter,
    clock,
    logger,
    metrics,
    sampler: new LogSampler(() => clock.now().getTime()),
    webhookSecret: 'webhookSecret' in options ? options.webhookSecret : WEBHOOK_SECRET,
    limits,
  });
  const accounts = new AccountService({
    accounts: store,
    sessions: createActiveSessionReader(store),
    unitOfWork,
    limiter,
    clock,
    logger,
    metrics,
    retry: { wait: options.retryWait ?? { months: 3 }, maxRetries: 3 },
    limits,
  });
  const notifications = new NotificationService({
    tokens,
    sender,
    limiter,
    clock,
    logger,
    metrics,
    limits,
  });
  const jwt: Authenticator = (req, res, next) => {
    const id = req.header('x-test-account');
    if (!id) {
      res.status(401).json({ code: 'UNAUTHORIZED' });
      return;
    }
    res.locals.accountId = id;
    next();
  };
  const app = createHttpApp({
    logger,
    routes: [...kycRoutes(kyc), ...accountRoutes(accounts), ...notificationRoutes(notifications)],
    authenticators: { jwt },
    middlewares: [clientIpMiddleware('socket')],
    rawBodyRoutes: KYC_RAW_BODY_ROUTES,
  });
  return {
    clock,
    logger,
    lines,
    text,
    store,
    unitOfWork,
    provider,
    sender,
    tokens,
    metrics,
    limiter,
    decisions,
    kyc,
    accounts,
    notifications,
    app,
  };
}

export type U3 = ReturnType<typeof buildU3>;
