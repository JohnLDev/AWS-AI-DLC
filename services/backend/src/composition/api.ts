import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Logger } from 'pino';
import type { AppConfig } from '../platform/config';
import { systemClock, type Clock } from '../platform/clock';
import { clientIpMiddleware } from '../platform/http/client-ip';
import type { Authenticator, RouteDefinition } from '../platform/http/routes';
import { RateLimiter } from '../platform/rate-limit/limiter';
import { PgRateLimitStore } from '../platform/rate-limit/repository';
import type { Database } from '../modules/database';
import { ConsentService } from '../modules/consent/application/consent-service';
import {
  PgConsentDocumentRepository,
  PgConsentRecordReader,
} from '../modules/consent/adapters/persistence/pg-consent';
import {
  PgAccountCreationUnitOfWork,
  PgAccountRepository,
  PgIdentityIntentRepository,
} from '../modules/account/adapters/persistence/pg-account';
import { RegistrationService } from '../modules/registration/application/registration-service';
import {
  PgDraftRepository,
  PgPhoneCodeRepository,
} from '../modules/registration/adapters/persistence/pg-registration';
import { createPhoneCodeSender } from '../modules/registration/adapters/external/phone-code-sender';
import { registrationRoutes } from '../modules/registration/adapters/http/routes';
import { PasswordPolicy } from '../modules/auth/application/password-policy';
import {
  PwnedPasswordsChecker,
  disabledBreachChecker,
} from '../modules/auth/adapters/external/pwned-passwords';
import { draftAuthenticator, jwtAuthenticator } from '../modules/auth/adapters/http/authenticators';
import type { IdentityProvider } from '../modules/auth/domain/identity';
import { createIdentityProvider } from './identity';
import { AccountCreationService } from '../services/account-creation-service';

export interface ApiComposition {
  routes: RouteDefinition[];
  authenticators: Record<string, Authenticator>;
  middlewares: ReturnType<typeof clientIpMiddleware>[];
  identity: IdentityProvider;
  registration: RegistrationService;
}

/** Monta os módulos da U2 para o processo da API. As fatias U3 e U4 acrescentam as suas rotas aqui. */
export async function composeApi(input: {
  config: AppConfig;
  db: Kysely<Database>;
  logger: Logger;
  clock?: Clock;
  identity?: IdentityProvider;
  fetchImpl?: typeof fetch;
}): Promise<ApiComposition> {
  const { config, db, logger } = input;
  const clock = input.clock ?? systemClock;
  const limiter = new RateLimiter(new PgRateLimitStore(db), config.registration.rateLimitPepper, logger, () =>
    clock.now(),
  );
  const identity = input.identity ?? (await createIdentityProvider(config));
  const consents = new ConsentService(
    new PgConsentDocumentRepository(db),
    new PgConsentRecordReader(db),
    randomUUID,
  );
  const accounts = new PgAccountRepository(db);
  const checker = config.registration.pwnedCheckEnabled
    ? new PwnedPasswordsChecker(input.fetchImpl)
    : disabledBreachChecker;
  const passwordPolicy = new PasswordPolicy(checker, logger);

  const registration = new RegistrationService({
    drafts: new PgDraftRepository(db),
    codes: new PgPhoneCodeRepository(db),
    accounts,
    consents,
    limiter,
    codeSender: createPhoneCodeSender(config.mocks.phoneCodeSimulated, logger),
    clock,
    logger,
    config: {
      draftTtlHours: config.registration.draftTtlHours,
      phoneCodeSimulated: config.mocks.phoneCodeSimulated,
      phoneCodePepper: config.registration.phoneCodePepper,
      limits: config.registration.limits,
    },
  });

  const accountCreation = new AccountCreationService({
    accounts,
    unitOfWork: new PgAccountCreationUnitOfWork(db),
    intents: new PgIdentityIntentRepository(db),
    identity,
    consents,
    passwordPolicy,
    limiter,
    clock,
    logger,
    limits: config.registration.limits,
  });

  return {
    routes: registrationRoutes({
      registration,
      consents,
      accountCreation,
      passwordPolicy,
      limiter,
      passwordCheckPerDraftHour: config.registration.limits.passwordCheckPerDraftHour,
    }),
    authenticators: {
      draft: draftAuthenticator(registration),
      draftForAccount: draftAuthenticator(registration, { allowCompleted: true }),
      jwt: jwtAuthenticator(identity),
    },
    middlewares: [clientIpMiddleware(config.clientIpSource)],
    identity,
    registration,
  };
}
