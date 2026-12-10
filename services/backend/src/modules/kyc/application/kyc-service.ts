import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import type { Clock } from '../../../platform/clock';
import { Errors, businessError } from '../../../platform/http/problem';
import type { KycMetrics } from '../../../platform/observability/kyc-metrics';
import type { LogSampler } from '../../../platform/observability/log-sampler';
import { maskTail } from '../../../platform/observability/mask';
import { HOUR_MS, MINUTE_MS, type RateLimiter } from '../../../platform/rate-limit/limiter';
import type { AccountRepository } from '../../account/application/ports';
import {
  ProviderAuthError,
  ProviderCircuitOpenError,
  ProviderUnavailableError,
} from '../domain/provider-errors';
import { outcomeFromDiditStatus } from '../domain/provider-outcome';
import { newSession, withSdkFinished, type KycProviderName } from '../domain/session';
import { verifyDiditWebhook, type WebhookRejection } from '../domain/webhook-verifier';
import type { KycDecisionService } from './decision-service';
import type { KycProvider, KycStore } from './ports';

export interface KycServiceDeps {
  store: KycStore;
  provider: KycProvider;
  /** Nome gravado nas sessões que este processo cria e procura. */
  providerName: KycProviderName;
  accounts: Pick<AccountRepository, 'findState'>;
  decisions: KycDecisionService;
  limiter: RateLimiter;
  clock: Clock;
  logger: Logger;
  metrics: KycMetrics;
  sampler: LogSampler;
  /** Sem segredo configurado, o webhook recusa tudo: um HMAC com chave vazia seria forjável. */
  webhookSecret: string | undefined;
  limits: { sessionPerAccountHour: number; sdkDonePerAccountHour: number; webhookPerOriginMinute: number };
  newId?: () => string;
}

export interface WebhookRequest {
  rawBody: Buffer;
  headers: Readonly<Record<string, string | string[] | undefined>>;
  /** Origem para o limite de taxa (IP do cliente, já reduzido, U2). */
  origin: string;
}

const KYC_NOT_ALLOWED = () =>
  businessError(409, 'KYC_NOT_ALLOWED', 'The account cannot start an identity validation now.');
const NO_ACTIVE_SESSION = () =>
  businessError(409, 'NO_ACTIVE_SESSION', 'There is no active identity validation.');

/** Casos de uso do KYC: sessão (KYC-01), aviso de conclusão (KYC-02) e webhook (KYC-03). */
export class KycService {
  private readonly newId: () => string;

  constructor(private readonly deps: KycServiceDeps) {
    this.newId = deps.newId ?? randomUUID;
  }

  /** R-SES-03: o `accountId` do corpo só serve para conferência. */
  private assertSameAccount(accountId: string, claimed: string | undefined): void {
    if (claimed !== undefined && claimed !== accountId) throw Errors.forbidden();
  }

  async startSession(
    accountId: string,
    claimedAccountId?: string,
  ): Promise<{ sessionToken: string; provider: KycProviderName }> {
    this.assertSameAccount(accountId, claimedAccountId);
    const { limiter, accounts, store, clock, metrics } = this.deps;
    await limiter.consume(
      { name: 'kyc-session:account', limit: this.deps.limits.sessionPerAccountHour, windowMs: HOUR_MS },
      accountId,
    );
    const state = await accounts.findState(accountId);
    if (!state) throw Errors.unauthorized();
    if (state.status !== 'AGUARDANDO_VALIDACAO') throw KYC_NOT_ALLOWED();

    const created = await this.createProviderSession(accountId);
    try {
      await store.run(async (tx) => {
        const account = await tx.lockAccount(accountId);
        if (!account || account.status !== 'AGUARDANDO_VALIDACAO') throw KYC_NOT_ALLOWED();
        await tx.supersedeActiveSessions(accountId, clock.now());
        await tx.insertSession(
          newSession({
            id: this.newId(),
            accountId,
            provider: created.provider,
            providerSessionId: created.providerSessionId,
            attempt: account.retryCount,
            now: clock.now(),
          }),
        );
      });
    } catch (error) {
      // R-SES-06: a sessão da Didit fica órfã e expira sozinha.
      this.deps.logger.error(
        { code: 'KYC_SESSION_NOT_SAVED', providerSession: maskTail(created.providerSessionId) },
        'could not save the identity validation session',
      );
      throw error;
    }
    metrics.sessionStarted(created.provider);
    return { sessionToken: created.sessionToken, provider: created.provider };
  }

  private async createProviderSession(accountId: string) {
    const { provider, metrics, logger } = this.deps;
    try {
      return await provider.createSession({ accountId });
    } catch (error) {
      if (error instanceof ProviderAuthError) {
        // Chave inválida ou sem crédito: ação humana. O status HTTP vai ao alarme, nunca a chave.
        metrics.providerAuthFailed(error.status);
        logger.error(
          { code: 'KYC_PROVIDER_AUTH_FAILED', status: error.status },
          'identity provider rejected the credentials',
        );
        throw Errors.providerUnavailable();
      }
      if (error instanceof ProviderCircuitOpenError) {
        metrics.providerUnavailable();
        logger.warn({ code: 'KYC_PROVIDER_CIRCUIT_OPEN' }, 'identity provider circuit is open');
        throw Errors.providerUnavailable();
      }
      if (error instanceof ProviderUnavailableError) {
        logger.warn({ code: 'KYC_PROVIDER_UNAVAILABLE' }, 'identity provider unavailable');
        const retryAt = error.retryAfterSeconds
          ? new Date(this.deps.clock.now().getTime() + error.retryAfterSeconds * 1000).toISOString()
          : undefined;
        throw Errors.providerUnavailable(retryAt);
      }
      throw error;
    }
  }

  /**
   * R-SES-07. O resultado que o SDK mostra no app nunca muda o status (R-STS-05): `sdkResult` só vai para o log.
   */
  async markSdkFinished(accountId: string, claimedAccountId?: string, sdkResult?: string): Promise<void> {
    this.assertSameAccount(accountId, claimedAccountId);
    const { limiter, store, clock, metrics, logger } = this.deps;
    await limiter.consume(
      { name: 'kyc-sdk-done:account', limit: this.deps.limits.sdkDonePerAccountHour, windowMs: HOUR_MS },
      accountId,
    );
    const marked = await store.run(async (tx) => {
      const account = await tx.lockAccount(accountId);
      if (!account) throw Errors.unauthorized();
      // O webhook pode chegar antes do aviso: a conta já saiu de AGUARDANDO_VALIDACAO e não é erro.
      if (account.status !== 'AGUARDANDO_VALIDACAO') return false;
      const session = await tx.lockActiveSession(accountId);
      if (!session) throw NO_ACTIVE_SESSION();
      const updated = withSdkFinished(session, clock.now());
      if (updated === session) return false;
      await tx.saveSession(updated);
      return true;
    });
    if (marked) {
      metrics.sdkCompleted();
      logger.info(
        { sdkResult: sdkResult ? sdkResult.slice(0, 32) : undefined },
        'sdk finished notice received',
      );
    }
  }

  /** F-U3-2: o webhook da Didit. Devolve normalmente quando a resposta é `200`, e lança o erro HTTP nos outros casos. */
  async handleWebhook(request: WebhookRequest): Promise<void> {
    const { limiter, clock, store, decisions } = this.deps;
    await limiter.consume(
      { name: 'webhook:origin', limit: this.deps.limits.webhookPerOriginMinute, windowMs: MINUTE_MS },
      request.origin,
    );

    const secret = this.deps.webhookSecret;
    const verification = secret
      ? verifyDiditWebhook({ rawBody: request.rawBody, headers: request.headers, now: clock.now(), secret })
      : ({ ok: false, reason: 'INVALID_SIGNATURE' } as const);
    if (!verification.ok) {
      this.rejectWebhook(verification.reason, request.origin);
      throw verification.reason === 'INVALID_BODY'
        ? Errors.validation([{ field: '(body)', code: 'INVALID_ENVELOPE' }])
        : Errors.unauthorized();
    }

    const envelope = verification.envelope;
    if (envelope.webhook_type !== 'status.updated') return;
    const outcome = outcomeFromDiditStatus(envelope.status);
    if (outcome.kind === 'PENDING') return;
    const providerStatus = envelope.status;
    const receivedAt = clock.now();

    if (outcome.kind === 'IGNORED') {
      this.deps.logger.info(
        { code: 'KYC_STATUS_IGNORED', providerStatus },
        'identity provider status ignored',
      );
      await store.recordStandaloneEvent({
        eventId: envelope.event_id,
        sessionId: null,
        source: 'webhook',
        providerStatus,
        outcome: 'IGNORED_STATUS',
        receivedAt,
      });
      return;
    }

    const session = await store.findSessionByProviderId(this.deps.providerName, envelope.session_id);
    if (!session) {
      this.deps.logger.warn(
        { code: 'KYC_SESSION_UNKNOWN', providerSession: maskTail(envelope.session_id) },
        'webhook for an unknown session',
      );
      await store.recordStandaloneEvent({
        eventId: envelope.event_id,
        sessionId: null,
        source: 'webhook',
        providerStatus,
        outcome: 'SESSION_UNKNOWN',
        receivedAt,
      });
      return;
    }

    await decisions.apply({
      eventId: envelope.event_id,
      source: 'webhook',
      sessionId: session.id,
      accountId: session.accountId,
      providerStatus,
      outcome,
      vendorData: envelope.vendor_data ?? null,
    });
  }

  private rejectWebhook(reason: WebhookRejection, origin: string): void {
    this.deps.metrics.webhookRejected(reason);
    // No máximo uma linha por motivo e origem a cada 10 s (NFR Design, seção 8). Sem corpo, assinatura nem segredo.
    if (this.deps.sampler.shouldLog(`${reason}:${origin}`)) {
      this.deps.logger.warn({ code: 'WEBHOOK_REJECTED', reason, origin }, 'webhook rejected');
    }
  }
}
