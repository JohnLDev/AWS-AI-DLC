import type { Logger } from 'pino';
import type { Clock } from '../../../platform/clock';
import type { JobDefinition } from '../../../platform/jobs/types';
import type { KycMetrics } from '../../../platform/observability/kyc-metrics';
import { maskTail } from '../../../platform/observability/mask';
import type { KycDecisionService } from '../application/decision-service';
import type { KycProvider, KycStore } from '../application/ports';
import { pollEventId } from '../domain/event-id';
import {
  ProviderAuthError,
  ProviderCircuitOpenError,
  ProviderUnavailableError,
} from '../domain/provider-errors';
import { pollClockStart, withPollStopped, withPolled, type KycSession } from '../domain/session';

export const KYC_RECONCILIATION_LOCK = 2004;
export const POLL_BATCH_SIZE = 50;

export interface ReconciliationDeps {
  store: KycStore;
  provider: KycProvider;
  decisions: KycDecisionService;
  clock: Clock;
  logger: Logger;
  metrics: KycMetrics;
  config: {
    minAgeSeconds: number;
    unfinishedAfterSeconds: number;
    giveUpHours: number;
    reviewLimitHours: number;
  };
}

export interface ReconciliationResult {
  polled: number;
  applied: number;
  stopped: number;
  failed: number;
  /** A rotina parou cedo (credencial recusada, breaker aberto ou cancelamento). */
  skipped: boolean;
}

/**
 * F-U3-3 (R-REC): consulta a Didit das sessões sem resultado e aplica o resultado pela mesma transação do webhook.
 * A chamada à Didit nunca acontece com uma transação aberta, e uma sessão por transação.
 */
export async function reconcileKycSessions(
  deps: ReconciliationDeps,
  signal?: AbortSignal,
): Promise<ReconciliationResult> {
  const { store, provider, decisions, clock, logger, metrics, config } = deps;
  const result: ReconciliationResult = { polled: 0, applied: 0, stopped: 0, failed: 0, skipped: false };
  const candidates = await store.selectPollCandidates({
    now: clock.now(),
    minAgeSeconds: config.minAgeSeconds,
    unfinishedAfterSeconds: config.unfinishedAfterSeconds,
    limit: POLL_BATCH_SIZE,
  });

  for (const session of candidates) {
    if (signal?.aborted) {
      result.skipped = true;
      break;
    }
    if (isOverdue(session, clock.now(), config)) {
      await stopPolling(deps, session);
      result.stopped += 1;
      continue;
    }
    try {
      const decision = await provider.getDecision({
        providerSessionId: session.providerSessionId,
        sdkFinished: session.sdkFinishedAt !== null,
      });
      result.polled += 1;
      const { outcome, providerStatus } = decision;
      if (outcome.kind === 'DECISION' || outcome.kind === 'SESSION_ENDED') {
        const applied = await decisions.apply({
          eventId: pollEventId(session.providerSessionId, providerStatus),
          source: 'consulta_periodica',
          sessionId: session.id,
          accountId: session.accountId,
          providerStatus,
          outcome,
        });
        if (applied.kind === 'APPLIED') result.applied += 1;
      }
      await touchPolled(deps, session.id, providerStatus);
    } catch (error) {
      if (error instanceof ProviderAuthError) {
        // Credencial recusada: pede ação humana e a rotina pula o resto da execução (R-REC, NFR Design 5).
        metrics.providerAuthFailed(error.status);
        logger.error(
          { code: 'KYC_PROVIDER_AUTH_FAILED', status: error.status },
          'reconciliation skipped: credentials rejected',
        );
        result.skipped = true;
        break;
      }
      if (error instanceof ProviderCircuitOpenError) {
        metrics.providerUnavailable();
        logger.warn(
          { code: 'KYC_PROVIDER_CIRCUIT_OPEN' },
          'reconciliation skipped: provider circuit is open',
        );
        result.skipped = true;
        break;
      }
      result.failed += 1;
      logger.warn(
        {
          code:
            error instanceof ProviderUnavailableError
              ? 'KYC_PROVIDER_UNAVAILABLE'
              : 'KYC_RECONCILIATION_FAILED',
          providerSession: maskTail(session.providerSessionId),
          errorName: error instanceof Error ? error.name : 'UNKNOWN',
        },
        'could not reconcile a session; the next run tries again',
      );
    }
  }
  return result;
}

/** R-REC-05 e 06: 24 h sem resultado (7 dias para `EM_ANALISE`). */
function isOverdue(session: KycSession, now: Date, config: ReconciliationDeps['config']): boolean {
  const limitHours = session.status === 'EM_ANALISE' ? config.reviewLimitHours : config.giveUpHours;
  return now.getTime() - pollClockStart(session).getTime() > limitHours * 3_600_000;
}

async function stopPolling(deps: ReconciliationDeps, session: KycSession): Promise<void> {
  const now = deps.clock.now();
  await deps.store.run(async (tx) => {
    const current = await tx.lockSession(session.id);
    if (current && current.pollStoppedAt === null) await tx.saveSession(withPollStopped(current, now));
  });
  deps.metrics.resultOverdue();
  deps.logger.warn(
    {
      code: 'KYC_RESULT_OVERDUE',
      providerSession: maskTail(session.providerSessionId),
      status: session.status,
    },
    'identity validation without result; polling stopped',
  );
}

async function touchPolled(
  deps: ReconciliationDeps,
  sessionId: string,
  providerStatus: string,
): Promise<void> {
  const now = deps.clock.now();
  await deps.store.run(async (tx) => {
    const current = await tx.lockSession(sessionId);
    if (current) await tx.saveSession(withPolled(current, now, providerStatus));
  });
}

export function kycReconciliationJob(deps: ReconciliationDeps, intervalSeconds: number): JobDefinition {
  return {
    name: 'KycReconciliationJob',
    lockKey: KYC_RECONCILIATION_LOCK,
    intervalMs: intervalSeconds * 1000,
    timeoutMs: 2 * 60 * 1000,
    run: async (signal) => {
      await reconcileKycSessions(deps, signal);
    },
  };
}
