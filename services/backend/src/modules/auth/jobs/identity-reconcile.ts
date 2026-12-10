import type { Logger } from 'pino';
import type { Clock } from '../../../platform/clock';
import { emitMetric } from '../../../platform/observability/metrics';
import type { JobDefinition } from '../../../platform/jobs/types';
import type { AccountRepository, IdentityIntentRepository } from '../../account/application/ports';
import type { IdentityProvider } from '../domain/identity';

export const INTENT_STALE_MS = 15 * 60 * 1000;
export const ORPHAN_ALARM_AFTER_FAILURES = 3;

/** NFR Design U2, seção 3: apaga do provedor os usuários de intenções sem conta. */
export async function reconcileIdentities(deps: {
  intents: IdentityIntentRepository;
  accounts: Pick<AccountRepository, 'findStatus'>;
  identity: IdentityProvider;
  clock: Clock;
  logger: Logger;
  signal?: AbortSignal;
}): Promise<{ deleted: number; kept: number; failed: number }> {
  const stale = await deps.intents.findStale(new Date(deps.clock.now().getTime() - INTENT_STALE_MS), 100);
  const result = { deleted: 0, kept: 0, failed: 0 };
  for (const intent of stale) {
    if (deps.signal?.aborted) break;
    // A conta existe: a falha foi entre o commit e a limpeza. Mantém o usuário e apaga a intenção.
    if (await deps.accounts.findStatus(intent.accountId)) {
      await deps.intents.delete(intent.accountId);
      result.kept += 1;
      continue;
    }
    try {
      await deps.identity.deleteUser(intent.accountId);
      await deps.intents.delete(intent.accountId);
      result.deleted += 1;
    } catch (error) {
      result.failed += 1;
      const failures = await deps.intents.recordFailure(intent.accountId);
      if (failures >= ORPHAN_ALARM_AFTER_FAILURES) {
        deps.logger.error(
          {
            code: 'IDENTITY_ORPHANED',
            accountId: intent.accountId,
            errorName: error instanceof Error ? error.name : 'UNKNOWN',
          },
          'IDENTITY_ORPHANED',
        );
        emitMetric(deps.logger, 'IdentityOrphaned', 1);
      }
    }
  }
  return result;
}

export function identityReconcileJob(
  deps: Omit<Parameters<typeof reconcileIdentities>[0], 'signal'>,
): JobDefinition {
  return {
    name: 'IdentityReconcileJob',
    lockKey: 2003,
    intervalMs: 5 * 60 * 1000,
    timeoutMs: 2 * 60 * 1000,
    run: async (signal) => {
      await reconcileIdentities({ ...deps, signal });
    },
  };
}
