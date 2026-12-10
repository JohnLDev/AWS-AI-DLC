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
import { composeKyc } from './kyc';
import { composeAuth } from './auth';
import { authRoutes } from '../modules/auth/adapters/http/routes';
import { homeRoutes } from '../modules/account/adapters/http/home-routes';
import { HomeService } from '../modules/account/application/home-service';
import { accountRoutes } from '../modules/account/adapters/http/routes';
import { KYC_RAW_BODY_ROUTES, kycRoutes } from '../modules/kyc/adapters/http/routes';
import { notificationRoutes } from '../modules/notification/adapters/http/routes';
import type { RawBodyRoute } from '../platform/http/app';

export interface ApiComposition {
  routes: RouteDefinition[];
  authenticators: Record<string, Authenticator>;
  middlewares: ReturnType<typeof clientIpMiddleware>[];
  identity: IdentityProvider;
  registration: RegistrationService;
  rawBodyRoutes: readonly RawBodyRoute[];
}

/** Monta os módulos da U2 e da U3 para o processo da API. A fatia U4 acrescenta as suas rotas aqui. */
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

  const auth = composeAuth({ config, db, logger, clock, identity, limiter });
  const accountCreation = new AccountCreationService({
    sessions: auth.sessions,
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

  const u3 = composeKyc({ config, db, logger, clock, fetchImpl: input.fetchImpl });
  return {
    routes: [
      ...registrationRoutes({
        registration,
        consents,
        accountCreation,
        passwordPolicy,
        limiter,
        passwordCheckPerDraftHour: config.registration.limits.passwordCheckPerDraftHour,
      }),
      ...kycRoutes(u3.kyc),
      ...accountRoutes(u3.accounts),
      ...notificationRoutes(u3.notifications),
      ...authRoutes({
        login: auth.login,
        sessions: auth.sessions,
        limiter,
        refreshPerIpMinute: config.auth.limits.refreshPerIpMinute,
      }),
      ...homeRoutes(new HomeService(accounts)),
    ],
    authenticators: {
      draft: draftAuthenticator(registration),
      draftForAccount: draftAuthenticator(registration, { allowCompleted: true }),
      jwt: jwtAuthenticator(identity),
    },
    middlewares: [clientIpMiddleware(config.clientIpSource)],
    identity,
    registration,
    rawBodyRoutes: KYC_RAW_BODY_ROUTES,
  };
}
