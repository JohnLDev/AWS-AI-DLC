import type { Clock } from '../../../platform/clock';
import type { JobDefinition } from '../../../platform/jobs/types';
import type { KycStore } from '../application/ports';

export const KYC_EVENT_CLEANUP_LOCK = 2006;
export const EVENT_RETENTION_DAYS = 90;
export const EVENT_CLEANUP_BATCH = 500;

/** LGPD (U3-NFR-SEG-07): apaga os eventos processados com mais de 90 dias, em lotes de 500. */
export async function deleteOldKycEvents(
  store: KycStore,
  clock: Clock,
  signal?: AbortSignal,
): Promise<number> {
  const before = new Date(clock.now().getTime() - EVENT_RETENTION_DAYS * 86_400_000);
  let total = 0;
  for (;;) {
    const deleted = await store.deleteEventsReceivedBefore(before, EVENT_CLEANUP_BATCH);
    total += deleted;
    if (deleted < EVENT_CLEANUP_BATCH || signal?.aborted) return total;
  }
}

export function kycEventCleanupJob(store: KycStore, clock: Clock): JobDefinition {
  return {
    name: 'KycEventCleanupJob',
    lockKey: KYC_EVENT_CLEANUP_LOCK,
    intervalMs: 60 * 60 * 1000,
    timeoutMs: 2 * 60 * 1000,
    run: async (signal) => {
      await deleteOldKycEvents(store, clock, signal);
    },
  };
}
