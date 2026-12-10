import type { Kysely } from 'kysely';
import type { Logger } from 'pino';
import type { AppConfig } from '../platform/config';
import { systemClock, type Clock } from '../platform/clock';
import { kycMetrics } from '../platform/observability/kyc-metrics';
import { LogSampler } from '../platform/observability/log-sampler';
import { RateLimiter } from '../platform/rate-limit/limiter';
import { PgRateLimitStore } from '../platform/rate-limit/repository';
import type { Database } from '../modules/database';
import {
  PgAccountRepository,
  PgAccountStatusUnitOfWork,
} from '../modules/account/adapters/persistence/pg-account';
import { AccountService } from '../modules/account/application/account-service';
import { DiditKycProvider } from '../modules/kyc/adapters/external/didit-provider';
import { MockKycProvider } from '../modules/kyc/adapters/external/mock-provider';
import { PgKycStore } from '../modules/kyc/adapters/persistence/pg-kyc';
import { createActiveSessionReader } from '../modules/kyc/application/active-session-reader';
import { KycDecisionService } from '../modules/kyc/application/decision-service';
import { KycService } from '../modules/kyc/application/kyc-service';
import type { KycProvider } from '../modules/kyc/application/ports';
import { ExpoPushSender } from '../modules/notification/adapters/external/expo-push-sender';
import { MockPushSender } from '../modules/notification/adapters/external/mock-push-sender';
import { PgPushTokenRepository } from '../modules/notification/adapters/persistence/pg-push-tokens';
import { NotificationService } from '../modules/notification/application/notification-service';
import type { PushSender } from '../modules/notification/application/ports';

export interface KycComposition {
  store: PgKycStore;
  provider: KycProvider;
  decisions: KycDecisionService;
  kyc: KycService;
  accounts: AccountService;
  notifications: NotificationService;
  mockActive: boolean;
  metrics: ReturnType<typeof kycMetrics>;
}

/** Montagem da U3 (KYC, conta e notificação), usada pelo processo da API e pelo worker. */
export function composeKyc(input: {
  config: AppConfig;
  db: Kysely<Database>;
  logger: Logger;
  clock?: Clock;
  fetchImpl?: typeof fetch;
}): KycComposition {
  const { config, db, logger } = input;
  const clock = input.clock ?? systemClock;
  const metrics = kycMetrics(logger);
  const limiter = new RateLimiter(new PgRateLimitStore(db), config.registration.rateLimitPepper, logger, () =>
    clock.now(),
  );
  const store = new PgKycStore(db);
  const mockProvider = config.mocks.adapters.kyc === 'mock';
  const mockActive = mockProvider || config.mocks.kycMock;
  const provider: KycProvider = mockProvider
    ? new MockKycProvider()
    : new DiditKycProvider({
        baseUrl: config.kyc.didit.baseUrl,
        apiKey: config.kyc.didit.apiKey ?? '',
        workflowId: config.kyc.didit.workflowId ?? '',
        fetchImpl: input.fetchImpl,
      });
  const decisions = new KycDecisionService({ store, clock, logger, metrics, mockActive });
  const accountRepository = new PgAccountRepository(db);
  const kyc = new KycService({
    store,
    provider,
    providerName: mockProvider ? 'mock' : 'didit',
    accounts: accountRepository,
    decisions,
    limiter,
    clock,
    logger,
    metrics,
    sampler: new LogSampler(),
    webhookSecret: config.kyc.didit.webhookSecret,
    limits: {
      sessionPerAccountHour: config.kyc.limits.sessionPerAccountHour,
      sdkDonePerAccountHour: config.kyc.limits.sdkDonePerAccountHour,
      webhookPerOriginMinute: config.kyc.limits.webhookPerOriginMinute,
    },
  });
  const accounts = new AccountService({
    accounts: accountRepository,
    sessions: createActiveSessionReader(store),
    unitOfWork: new PgAccountStatusUnitOfWork(db),
    limiter,
    clock,
    logger,
    metrics,
    retry: {
      wait: { months: config.kyc.retry.waitMonths, seconds: config.kyc.retry.waitSeconds },
      maxRetries: config.kyc.retry.maxRetries,
    },
    limits: {
      accountReadPerAccountMinute: config.kyc.limits.accountReadPerAccountMinute,
      retryPerAccountHour: config.kyc.limits.retryPerAccountHour,
    },
  });
  const sender: PushSender =
    config.mocks.adapters.push === 'mock'
      ? new MockPushSender(logger)
      : new ExpoPushSender({ accessToken: config.notification.expoAccessToken, fetchImpl: input.fetchImpl });
  const notifications = new NotificationService({
    tokens: new PgPushTokenRepository(db),
    sender,
    limiter,
    clock,
    logger,
    metrics,
    limits: config.notification.limits,
  });
  return { store, provider, decisions, kyc, accounts, notifications, mockActive, metrics };
}
