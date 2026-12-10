import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import type { Clock } from '../../../platform/clock';
import { businessError } from '../../../platform/http/problem';
import type { AuthMetrics } from '../../../platform/observability/auth-metrics';
import { tokenHash } from '../domain/cpf-key';
import type { IdentityProvider, SessionTokens } from '../domain/identity';
import type { TokenFamilyRepository } from './ports';

/** 10 s de tolerância do Cognito mais 2 s de folga de relógio (NFR Design, seção 2). */
export const REUSE_GRACE_MS = 12_000;

export interface SessionServiceDeps {
  identity: IdentityProvider;
  families: TokenFamilyRepository;
  clock: Clock;
  logger: Logger;
  metrics: AuthMetrics;
  newId?: () => string;
  graceMs?: number;
}

export interface RenewedSession {
  accessToken: string;
  refreshToken: string;
  accessExpiresIn: number;
}

const INVALID_REFRESH_TOKEN = () =>
  businessError(401, 'INVALID_REFRESH_TOKEN', 'The refresh token is not valid. Sign in again.');

/**
 * Sessão de login (LC-U4-04): emissão, renovação com detecção de reuso e revogação. Só o SHA-256 do refresh token
 * é gravado, e nenhum token vai para log nem para métrica (U4-NFR-SEG-04).
 */
export class SessionService {
  private readonly newId: () => string;
  private readonly graceMs: number;

  constructor(private readonly deps: SessionServiceDeps) {
    this.newId = deps.newId ?? randomUUID;
    this.graceMs = deps.graceMs ?? REUSE_GRACE_MS;
  }

  /** Registra o refresh token de um login (ou da criação da conta, U2) numa família nova. */
  async issue(accountId: string, tokens: Pick<SessionTokens, 'refreshToken'>): Promise<void> {
    const now = this.deps.clock.now();
    await this.deps.families.insert({
      tokenHash: tokenHash(tokens.refreshToken),
      familyId: this.newId(),
      accountId,
      familyStartedAt: now,
      issuedAt: now,
    });
  }

  /** R-SSN-01 a 03. Lança `INVALID_REFRESH_TOKEN` (401) ou `IdentityUnavailableError` (vira 503 na rota). */
  async refresh(refreshToken: string): Promise<RenewedSession> {
    const { identity, families, clock, logger, metrics } = this.deps;
    const hash = tokenHash(refreshToken);
    const now = clock.now();
    const row = await families.find(hash);
    if (row) {
      if (row.revokedAt) throw INVALID_REFRESH_TOKEN();
      if (row.replacedAt && now.getTime() - row.replacedAt.getTime() > this.graceMs) {
        await this.handleReuse(refreshToken, row.familyId, row.accountId, now);
        throw INVALID_REFRESH_TOKEN();
      }
    }
    const refreshed = await identity.refresh(refreshToken);
    if (!refreshed) throw INVALID_REFRESH_TOKEN();
    if (refreshed.refreshToken) {
      // Token anterior à U4 não tem família: ela nasce aqui, com a conta do access token novo (decisão 4).
      const accountId = row?.accountId ?? (await identity.verifyAccessToken(refreshed.accessToken)).accountId;
      const next = {
        tokenHash: tokenHash(refreshed.refreshToken),
        familyId: row?.familyId ?? this.newId(),
        accountId,
        familyStartedAt: row?.familyStartedAt ?? now,
        issuedAt: now,
      };
      if (row) await families.rotate(hash, next, now);
      else await families.insert(next);
    }
    metrics.refreshSucceeded();
    logger.debug({ code: 'REFRESH_OK' }, 'session renewed');
    return {
      accessToken: refreshed.accessToken,
      // Sem rotação no provedor, o token continua o mesmo.
      refreshToken: refreshed.refreshToken ?? refreshToken,
      accessExpiresIn: refreshed.accessExpiresIn,
    };
  }

  /**
   * R-OUT-01. Só revoga se o token é da conta do JWT. Nunca falha para a pessoa: token desconhecido, de outra conta
   * ou já revogado não faz nada, e uma falha do provedor só vira métrica.
   */
  async revoke(accountId: string, refreshToken: string): Promise<void> {
    const { identity, families, clock, logger, metrics } = this.deps;
    const row = await families.find(tokenHash(refreshToken));
    if (!row || row.accountId !== accountId || row.revokedAt) return;
    try {
      await identity.revoke(refreshToken);
    } catch (error) {
      metrics.logoutRevokeFailed();
      logger.warn(
        { code: 'LOGOUT_REVOKE_FAILED', errorName: error instanceof Error ? error.name : 'UNKNOWN' },
        'could not revoke the refresh token at the identity provider',
      );
    }
    // A família é marcada mesmo que o provedor tenha falhado: a nossa renovação passa a recusá-la.
    await families.revokeFamily(row.familyId, clock.now());
  }

  /**
   * R-SSN-03: reuso fora da tolerância. A revogação no provedor usa o token apresentado, que pertence à mesma sessão
   * de tokens do Cognito, e a família inteira fica revogada aqui.
   */
  private async handleReuse(
    refreshToken: string,
    familyId: string,
    accountId: string,
    now: Date,
  ): Promise<void> {
    const { identity, families, logger, metrics } = this.deps;
    try {
      await identity.revoke(refreshToken);
    } catch (error) {
      logger.warn(
        { code: 'REUSE_REVOKE_FAILED', errorName: error instanceof Error ? error.name : 'UNKNOWN' },
        'could not revoke the reused refresh token at the identity provider',
      );
    }
    await families.revokeFamily(familyId, now);
    metrics.refreshReuseDetected();
    logger.error({ code: 'REFRESH_REUSE_DETECTED', accountId, familyId }, 'refresh token reuse detected');
  }
}
