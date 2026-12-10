import type { Logger } from 'pino';
import type { Clock } from '../../../platform/clock';
import type { JobDefinition } from '../../../platform/jobs/types';
import { maskTail } from '../../../platform/observability/mask';
import type { KycDecisionService } from '../application/decision-service';
import type { KycStore } from '../application/ports';
import { mockEventId } from '../domain/event-id';

export const MOCK_REVIEW_RESOLVER_LOCK = 2005;

export interface MockResolverDeps {
  store: KycStore;
  decisions: KycDecisionService;
  clock: Clock;
  logger: Logger;
  config: { delaySeconds: number };
}

/**
 * R-MCK-03: as contas de CPF 8 e 9 ficam 1 minuto em `EM_ANALISE` e depois recebem a decisão final do CPF
 * (8 aprova e 9 nega). Só é registrada com o mock ativo.
 */
export async function resolveMockReviews(deps: MockResolverDeps, signal?: AbortSignal): Promise<number> {
  const candidates = await deps.store.selectMockReviewCandidates({
    now: deps.clock.now(),
    delaySeconds: deps.config.delaySeconds,
    limit: 50,
  });
  let applied = 0;
  for (const candidate of candidates) {
    if (signal?.aborted) break;
    const session = await deps.store.findSessionByProviderId(
      candidate.providerSessionId.startsWith('mock-') ? 'mock' : 'didit',
      candidate.providerSessionId,
    );
    if (!session) continue;
    try {
      const result = await deps.decisions.apply({
        eventId: mockEventId(session.providerSessionId, 'FINAL'),
        source: 'mock',
        sessionId: session.id,
        accountId: candidate.accountId,
        providerStatus: 'mock-review-resolved',
        outcome: { kind: 'DECISION', decision: 'APPROVED' },
        mockFinal: true,
      });
      if (result.kind === 'APPLIED') applied += 1;
    } catch (error) {
      deps.logger.warn(
        {
          code: 'MOCK_REVIEW_FAILED',
          providerSession: maskTail(session.providerSessionId),
          errorName: error instanceof Error ? error.name : 'UNKNOWN',
        },
        'could not resolve a mock review; the next run tries again',
      );
    }
  }
  return applied;
}

export function mockReviewResolverJob(deps: MockResolverDeps, intervalSeconds: number): JobDefinition {
  return {
    name: 'MockReviewResolverJob',
    lockKey: MOCK_REVIEW_RESOLVER_LOCK,
    intervalMs: intervalSeconds * 1000,
    timeoutMs: 60 * 1000,
    run: async (signal) => {
      await resolveMockReviews(deps, signal);
    },
  };
}
