import type { JobDefinition } from '../../../platform/jobs/types';
import type { RateLimitStore } from '../../../platform/rate-limit/limiter';
import type { Clock } from '../../../platform/clock';
import type { DraftRepository } from '../application/ports';

export const DRAFT_CLEANUP_BATCH = 500;

/** R-DRF-04: apaga rascunhos vencidos e concluídos há mais de 24 h, em lotes de 500. */
export async function deleteExpiredDrafts(
  drafts: DraftRepository,
  clock: Clock,
  signal?: AbortSignal,
): Promise<number> {
  const now = clock.now();
  const completedBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  let total = 0;
  for (;;) {
    const deleted = await drafts.deleteExpired(now, completedBefore, DRAFT_CLEANUP_BATCH);
    total += deleted;
    if (deleted < DRAFT_CLEANUP_BATCH || signal?.aborted) return total;
  }
}

export function draftCleanupJob(drafts: DraftRepository, clock: Clock): JobDefinition {
  return {
    name: 'DraftCleanupJob',
    lockKey: 2001,
    intervalMs: 60 * 60 * 1000,
    timeoutMs: 2 * 60 * 1000,
    run: async (signal) => {
      await deleteExpiredDrafts(drafts, clock, signal);
    },
  };
}

/** Apaga, a cada hora, janelas de contagem encerradas há mais de 1 hora (as janelas são de 1 hora). */
export function rateLimitCleanupJob(store: RateLimitStore, clock: Clock): JobDefinition {
  return {
    name: 'RateLimitCleanupJob',
    lockKey: 2002,
    intervalMs: 60 * 60 * 1000,
    timeoutMs: 2 * 60 * 1000,
    run: async () => {
      await store.deleteWindowsBefore(new Date(clock.now().getTime() - 2 * 60 * 60 * 1000));
    },
  };
}
