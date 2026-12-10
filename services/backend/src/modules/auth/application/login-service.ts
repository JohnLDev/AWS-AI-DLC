import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import type { Clock } from '../../../platform/clock';
import { Errors, businessError } from '../../../platform/http/problem';
import type { AuthMetrics } from '../../../platform/observability/auth-metrics';
import type { LogSampler } from '../../../platform/observability/log-sampler';
import { HOUR_MS, MINUTE_MS, type RateLimiter } from '../../../platform/rate-limit/limiter';
import { monotonicTimer, waitUntilElapsed, type Timer } from '../../../platform/timing/min-duration';
import type { AccountRepository } from '../../account/application/ports';
import { cpfKeyOf, cpfKeySubject } from '../domain/cpf-key';
import { IdentityUnavailableError, type IdentityProvider } from '../domain/identity';
import type { LockoutRepository } from './ports';
import type { SessionService } from './session-service';

export interface LoginServiceDeps {
  lockouts: LockoutRepository;
  accounts: Pick<AccountRepository, 'findIdByCpf'>;
  identity: IdentityProvider;
  sessions: Pick<SessionService, 'issue'>;
  limiter: RateLimiter;
  /** Pepper do HMAC da chave do bloqueio (`RATE_LIMIT_PEPPER`). */
  pepper: string;
  clock: Clock;
  logger: Logger;
  metrics: AuthMetrics;
  sampler: LogSampler;
  limits: { loginPerIpMinute: number; loginCpfDistinctPerIpHour: number };
  /** Piso de tempo do `INVALID_CREDENTIALS`, em ms (U4-NFR-SEG-03). */
  failureMinMs: number;
  timer?: Timer;
  /** Gera o nome inexistente usado com CPF sem conta (um novo a cada chamada). */
  newUnknownUsername?: () => string;
}

export interface LoginResult {
  accessToken: string;
  refreshToken: string;
  accessExpiresIn: number;
}

const INVALID_CREDENTIALS = () => businessError(401, 'INVALID_CREDENTIALS', 'CPF or password is invalid.');

/**
 * Login com CPF e senha (F-U4-1). Ordem: limites por IP, reserva da tentativa (R-LCK-04), busca da conta,
 * autenticação (nome inexistente para CPF sem conta), liquidação e piso de tempo nos erros de credencial.
 * A chamada ao provedor nunca acontece com uma transação aberta.
 */
export class LoginService {
  private readonly timer: Timer;
  private readonly newUnknownUsername: () => string;

  constructor(private readonly deps: LoginServiceDeps) {
    this.timer = deps.timer ?? monotonicTimer;
    this.newUnknownUsername = deps.newUnknownUsername ?? randomUUID;
  }

  /** `cpf` já vem validado e normalizado (11 dígitos) pela rota. `origin` é o IP do cliente já reduzido (U2). */
  async login(input: { cpf: string; password: string; origin: string }): Promise<LoginResult> {
    const { limiter, lockouts, accounts, identity, sessions, clock, logger, metrics, limits } = this.deps;
    const startedAt = this.timer.now();
    const cpfKey = cpfKeyOf(this.deps.pepper, input.cpf);
    const subject = cpfKeySubject(cpfKey);

    await limiter.consume(
      { name: 'login:ip', limit: limits.loginPerIpMinute, windowMs: MINUTE_MS },
      input.origin,
    );
    await limiter.consumeDistinct(
      { name: 'login-cpf-distinct:ip', limit: limits.loginCpfDistinctPerIpHour, windowMs: HOUR_MS },
      input.origin,
      cpfKey,
    );

    const reservation = await lockouts.reserve(cpfKey, clock.now());
    if (reservation.result.decision === 'LOCKED') {
      this.logAttempt('LOGIN_LOCKED', {
        subject,
        origin: input.origin,
        level: reservation.result.state.level,
      });
      throw businessError(429, 'LOGIN_LOCKED', 'Login is locked. Try again later.', {
        retryAt: reservation.result.retryAt.toISOString(),
      });
    }
    if (reservation.result.locked) metrics.loginLocked(reservation.result.state.level);

    const accountId = await accounts.findIdByCpf(input.cpf);
    let tokens;
    try {
      // CPF sem conta autentica um nome inexistente, para a chamada e o tempo serem do mesmo tamanho (R-LGN-04).
      tokens = await identity.authenticate(accountId ?? this.newUnknownUsername(), input.password);
    } catch (error) {
      if (error instanceof IdentityUnavailableError) {
        // R-LCK-06: falha do provedor nunca bloqueia ninguém.
        await lockouts.release(cpfKey, reservation.before, reservation.result.state);
        metrics.loginReservationReleased();
        throw Errors.providerUnavailable();
      }
      throw error;
    }

    if (!accountId || !tokens) {
      metrics.loginFailed();
      this.logAttempt('LOGIN_FAILED', {
        subject,
        origin: input.origin,
        level: reservation.result.state.level,
      });
      await waitUntilElapsed(startedAt, this.deps.failureMinMs, this.timer);
      throw INVALID_CREDENTIALS();
    }

    // Falha ao gravar a família responde 500 e a reserva continua contada (falha fechada, U4-NFR-CON-07).
    await sessions.issue(accountId, tokens);
    await lockouts.settleSuccess(cpfKey);
    metrics.loginSucceeded();
    logger.info({ code: 'LOGIN_OK', accountId, subject, clientIp: input.origin }, 'login succeeded');
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      accessExpiresIn: tokens.accessExpiresIn,
    };
  }

  /** Registro da tentativa (SECURITY-14): sem CPF, senha, tokens nem a chave inteira, e amostrado por `code` e IP. */
  private logAttempt(
    code: 'LOGIN_FAILED' | 'LOGIN_LOCKED',
    data: { subject: string; origin: string; level: number },
  ) {
    if (!this.deps.sampler.shouldLog(`${code}:${data.origin}`)) return;
    this.deps.logger.warn(
      { code, subject: data.subject, clientIp: data.origin, level: data.level },
      'login attempt refused',
    );
  }
}
