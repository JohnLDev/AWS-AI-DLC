import type { Kysely } from 'kysely';
import type { Logger } from 'pino';
import type { AppConfig } from '../platform/config';
import { systemClock } from '../platform/clock';
import type { JobDefinition } from '../platform/jobs/types';
import { PgRateLimitStore } from '../platform/rate-limit/repository';
import type { Database } from '../modules/database';
import {
  PgAccountRepository,
  PgIdentityIntentRepository,
} from '../modules/account/adapters/persistence/pg-account';
import { PgDraftRepository } from '../modules/registration/adapters/persistence/pg-registration';
import { draftCleanupJob, rateLimitCleanupJob } from '../modules/registration/jobs/draft-cleanup';
import { identityReconcileJob } from '../modules/auth/jobs/identity-reconcile';
import { createIdentityProvider } from './identity';
import type { IdentityProvider } from '../modules/auth/domain/identity';
import type { OutboxConsumer } from '../platform/outbox/types';
import { composeKyc } from './kyc';
import { authCleanupJob } from '../modules/auth/jobs/auth-cleanup';
import { PgLockoutRepository } from '../modules/auth/adapters/persistence/pg-lockout';
import { PgTokenFamilyRepository } from '../modules/auth/adapters/persistence/pg-token-family';
import { kycReconciliationJob } from '../modules/kyc/jobs/kyc-reconciliation';
import { kycEventCleanupJob } from '../modules/kyc/jobs/kyc-event-cleanup';
import { mockReviewResolverJob } from '../modules/kyc/jobs/mock-review-resolver';
import { ACCOUNT_STATUS_CHANGED } from '../modules/notification/application/notification-service';

/**
 * Rotinas da U2 no worker (NFR Design U2, seção 6). Com o mock de identidade, cada processo tem os próprios
 * usuários em memória; a conciliação no worker só tem efeito com o Cognito real.
 */
export interface WorkerComposition {
  jobs: JobDefinition[];
  consumers: Record<string, OutboxConsumer>;
}

export async function composeWorker(input: {
  config: AppConfig;
  db: Kysely<Database>;
  logger: Logger;
  identity?: IdentityProvider;
}): Promise<WorkerComposition> {
  const { config, db, logger } = input;
  const drafts = new PgDraftRepository(db);
  const identity = input.identity ?? (await createIdentityProvider(config));
  const u3 = composeKyc({ config, db, logger });
  const jobs: JobDefinition[] = [
    draftCleanupJob(drafts, systemClock),
    rateLimitCleanupJob(new PgRateLimitStore(db), systemClock),
    identityReconcileJob({
      intents: new PgIdentityIntentRepository(db),
      accounts: new PgAccountRepository(db),
      identity,
      clock: systemClock,
      logger,
    }),
    kycReconciliationJob(
      {
        store: u3.store,
        provider: u3.provider,
        decisions: u3.decisions,
        clock: systemClock,
        logger,
        metrics: u3.metrics,
        config: {
          minAgeSeconds: config.kyc.pollMinAgeSeconds,
          unfinishedAfterSeconds: config.kyc.pollUnfinishedAfterSeconds,
          giveUpHours: config.kyc.pollGiveUpHours,
          reviewLimitHours: config.kyc.reviewPollLimitHours,
        },
      },
      config.kyc.pollIntervalSeconds,
    ),
    kycEventCleanupJob(u3.store, systemClock),
    authCleanupJob({
      lockouts: new PgLockoutRepository(db),
      families: new PgTokenFamilyRepository(db),
      clock: systemClock,
    }),
  ];
  if (u3.mockActive) {
    jobs.push(
      mockReviewResolverJob(
        {
          store: u3.store,
          decisions: u3.decisions,
          clock: systemClock,
          logger,
          config: { delaySeconds: config.kyc.mockReviewDelaySeconds },
        },
        config.kyc.mockResolverIntervalSeconds,
      ),
    );
  }
  return { jobs, consumers: { [ACCOUNT_STATUS_CHANGED]: u3.notifications.consumer() } };
}
