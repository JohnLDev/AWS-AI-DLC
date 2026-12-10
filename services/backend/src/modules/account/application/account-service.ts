import { randomUUID } from 'node:crypto';
import type { AccountView } from '@kyc/shared';
import type { Logger } from 'pino';
import type { Clock } from '../../../platform/clock';
import { Errors, businessError } from '../../../platform/http/problem';
import type { KycMetrics } from '../../../platform/observability/kyc-metrics';
import { HOUR_MS, MINUTE_MS, type RateLimiter } from '../../../platform/rate-limit/limiter';
import { deriveNextStep, AccountInvariantError } from '../domain/next-step';
import { retryAvailableAt, type RetryWait } from '../domain/retry-deadline';
import type { AccountRepository, AccountStatusUnitOfWork, ActiveSessionReader } from './ports';

export interface AccountServiceDeps {
  accounts: Pick<AccountRepository, 'findState' | 'lastDeclinedAt'>;
  sessions: ActiveSessionReader;
  unitOfWork: AccountStatusUnitOfWork;
  limiter: RateLimiter;
  clock: Clock;
  logger: Logger;
  metrics: KycMetrics;
  retry: { wait: RetryWait; maxRetries: number };
  limits: { accountReadPerAccountMinute: number; retryPerAccountHour: number };
  newId?: () => string;
}

/** Leitura da conta (KYC-05) e nova tentativa depois de uma negação (KYC-08). */
export class AccountService {
  private readonly newId: () => string;

  constructor(private readonly deps: AccountServiceDeps) {
    this.newId = deps.newId ?? randomUUID;
  }

  /** `GET /v1/accounts/me`. A conta vem sempre do token (R-ACC-01). */
  async getMyAccount(accountId: string): Promise<AccountView> {
    await this.deps.limiter.consume(
      {
        name: 'account-read:account',
        limit: this.deps.limits.accountReadPerAccountMinute,
        windowMs: MINUTE_MS,
      },
      accountId,
    );
    return this.buildView(accountId);
  }

  /** `POST /v1/accounts/me/kyc-retries` (R-RTY). Prazo e limite são conferidos no backend a cada chamada. */
  async requestKycRetry(accountId: string, claimedAccountId?: string): Promise<AccountView> {
    if (claimedAccountId !== undefined && claimedAccountId !== accountId) throw Errors.forbidden();
    const { limiter, unitOfWork, clock, retry } = this.deps;
    await limiter.consume(
      { name: 'kyc-retry:account', limit: this.deps.limits.retryPerAccountHour, windowMs: HOUR_MS },
      accountId,
    );
    await unitOfWork.run(async (tx) => {
      const account = await tx.lockAccount(accountId);
      if (!account) throw Errors.unauthorized();
      if (account.status !== 'NEGADA') {
        throw businessError(
          409,
          'NOT_DECLINED',
          'Only a declined account can retry the identity validation.',
        );
      }
      if (account.retryCount >= retry.maxRetries) {
        throw businessError(422, 'RETRY_LIMIT_REACHED', 'The retry limit was reached.');
      }
      const declinedAt = await tx.lastDeclinedAt(accountId);
      if (!declinedAt) throw new AccountInvariantError('NEGADA account without a decline in the history');
      const availableAt = retryAvailableAt(declinedAt, retry.wait);
      const now = clock.now();
      if (now.getTime() < availableAt.getTime()) {
        throw businessError(422, 'RETRY_TOO_EARLY', 'The retry is not available yet.', {
          retryAt: availableAt.toISOString(),
        });
      }
      await tx.changeStatus({
        accountId,
        from: 'NEGADA',
        to: 'AGUARDANDO_VALIDACAO',
        origin: 'nova_tentativa',
        eventId: null,
        now,
        historyId: this.newId(),
        incrementRetry: true,
      });
    });
    this.deps.metrics.retryRequested();
    return this.buildView(accountId);
  }

  private async buildView(accountId: string): Promise<AccountView> {
    const { accounts, sessions, clock, retry } = this.deps;
    const state = await accounts.findState(accountId);
    if (!state) throw Errors.unauthorized();
    const declinedAt = state.status === 'NEGADA' ? await accounts.lastDeclinedAt(accountId) : null;
    const activeSession =
      state.status === 'AGUARDANDO_VALIDACAO' ? await sessions.findActiveSession(accountId) : null;
    const step = deriveNextStep({
      status: state.status,
      retryCount: state.retryCount,
      maxRetries: retry.maxRetries,
      now: clock.now(),
      declinedAt,
      retryWait: retry.wait,
      activeSession,
    });
    return {
      accountId: state.id,
      status: state.status,
      nextStep: step.nextStep,
      ...(step.retryAvailableAt ? { retryAvailableAt: step.retryAvailableAt.toISOString() } : {}),
      retriesLeft: Math.max(0, retry.maxRetries - state.retryCount),
      resultDelayed: step.resultDelayed,
    };
  }
}
