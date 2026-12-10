import type { Kysely } from 'kysely';
import type { Logger } from 'pino';
import type { AppConfig } from '../platform/config';
import type { Clock } from '../platform/clock';
import { authMetrics } from '../platform/observability/auth-metrics';
import { LogSampler } from '../platform/observability/log-sampler';
import type { RateLimiter } from '../platform/rate-limit/limiter';
import type { Database } from '../modules/database';
import { PgAccountRepository } from '../modules/account/adapters/persistence/pg-account';
import { PgLockoutRepository } from '../modules/auth/adapters/persistence/pg-lockout';
import { PgTokenFamilyRepository } from '../modules/auth/adapters/persistence/pg-token-family';
import { LoginService } from '../modules/auth/application/login-service';
import { SessionService } from '../modules/auth/application/session-service';
import type { IdentityProvider } from '../modules/auth/domain/identity';

/** Montagem da U4 (login, sessão e bloqueio), usada pelo processo da API. O worker só precisa dos repositórios. */
export function composeAuth(input: {
  config: AppConfig;
  db: Kysely<Database>;
  logger: Logger;
  clock: Clock;
  identity: IdentityProvider;
  limiter: RateLimiter;
}) {
  const { config, db, logger, clock, identity, limiter } = input;
  const metrics = authMetrics(logger);
  const lockouts = new PgLockoutRepository(db);
  const families = new PgTokenFamilyRepository(db);
  const sessions = new SessionService({ identity, families, clock, logger, metrics });
  const login = new LoginService({
    lockouts,
    accounts: new PgAccountRepository(db),
    identity,
    sessions,
    limiter,
    pepper: config.registration.rateLimitPepper,
    clock,
    logger,
    metrics,
    sampler: new LogSampler(() => clock.now().getTime()),
    limits: config.auth.limits,
    failureMinMs: config.auth.loginFailureMinMs,
  });
  return { sessions, login, lockouts, families, metrics };
}
