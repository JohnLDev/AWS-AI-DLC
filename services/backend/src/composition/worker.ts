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

/**
 * Rotinas da U2 no worker (NFR Design U2, seção 6). Com o mock de identidade, cada processo tem os próprios
 * usuários em memória; a conciliação no worker só tem efeito com o Cognito real.
 */
export async function composeWorkerJobs(input: {
  config: AppConfig;
  db: Kysely<Database>;
  logger: Logger;
  identity?: IdentityProvider;
}): Promise<JobDefinition[]> {
  const { config, db, logger } = input;
  const drafts = new PgDraftRepository(db);
  const identity = input.identity ?? (await createIdentityProvider(config));
  return [
    draftCleanupJob(drafts, systemClock),
    rateLimitCleanupJob(new PgRateLimitStore(db), systemClock),
    identityReconcileJob({
      intents: new PgIdentityIntentRepository(db),
      accounts: new PgAccountRepository(db),
      identity,
      clock: systemClock,
      logger,
    }),
  ];
}
