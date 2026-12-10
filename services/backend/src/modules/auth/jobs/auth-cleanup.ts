import type { Clock } from '../../../platform/clock';
import type { JobDefinition } from '../../../platform/jobs/types';
import type { LockoutRepository, TokenFamilyRepository } from '../application/ports';

export const AUTH_CLEANUP_LOCK = 2007;
export const AUTH_CLEANUP_BATCH = 500;

/** Limpeza do acesso (U4-NFR-SEG-13): bloqueios ociosos há mais de 24 h e famílias com mais de 7 dias, em lotes de 500. */
export async function cleanAuthTables(
  deps: { lockouts: LockoutRepository; families: TokenFamilyRepository; clock: Clock },
  signal?: AbortSignal,
): Promise<{ lockouts: number; families: number }> {
  const drain = async (delete_: (now: Date, limit: number) => Promise<number>) => {
    let total = 0;
    for (;;) {
      const deleted = await delete_(deps.clock.now(), AUTH_CLEANUP_BATCH);
      total += deleted;
      if (deleted < AUTH_CLEANUP_BATCH || signal?.aborted) return total;
    }
  };
  return {
    lockouts: await drain((now, limit) => deps.lockouts.deleteIdle(now, limit)),
    families: await drain((now, limit) => deps.families.deleteStale(now, limit)),
  };
}

export function authCleanupJob(deps: {
  lockouts: LockoutRepository;
  families: TokenFamilyRepository;
  clock: Clock;
}): JobDefinition {
  return {
    name: 'AuthCleanupJob',
    lockKey: AUTH_CLEANUP_LOCK,
    intervalMs: 60 * 60 * 1000,
    timeoutMs: 2 * 60 * 1000,
    run: async (signal) => {
      await cleanAuthTables(deps, signal);
    },
  };
}
