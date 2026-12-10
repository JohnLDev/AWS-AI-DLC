import type { Kysely } from 'kysely';
import type { Pool } from 'pg';
import type { Logger } from 'pino';
import type { PlatformDatabase } from '../db/schema';
import { emitMetric } from '../observability/metrics';
import { errorCodeOf } from '../outbox/state';
import type { JobDefinition, JobRunOutcome } from './types';

export class JobTimeoutError extends Error {
  readonly code = 'JOB_TIMEOUT';
}

/**
 * Fluxo F4 (U1). A trava é um advisory lock numa conexão dedicada (`lockPool`), fora do pool da
 * aplicação. Se a task cair, a conexão fecha e o PostgreSQL libera a trava (R6.3).
 */
export async function runJobOnce(
  job: JobDefinition,
  deps: { db: Kysely<PlatformDatabase>; lockPool: Pool; logger: Logger },
): Promise<JobRunOutcome> {
  const startedAt = new Date();
  const client = await deps.lockPool.connect();
  let outcome: JobRunOutcome = 'OK';
  let errorCode: string | null = null;
  let locked = false;
  try {
    const result = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1) AS locked', [
      job.lockKey,
    ]);
    locked = result.rows[0]?.locked === true;
    if (!locked) {
      outcome = 'PULADA_SEM_TRAVA';
    } else {
      const controller = new AbortController();
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new JobTimeoutError(`job ${job.name} timed out`));
        }, job.timeoutMs);
      });
      try {
        await Promise.race([job.run(controller.signal), timeout]);
      } finally {
        clearTimeout(timer);
      }
    }
  } catch (error) {
    outcome = 'FALHOU';
    errorCode = errorCodeOf(error);
    deps.logger.error({ job: job.name, errorCode }, 'job failed');
  } finally {
    if (locked) await client.query('SELECT pg_advisory_unlock($1)', [job.lockKey]).catch(() => undefined);
    client.release();
  }

  await deps.db
    .insertInto('job_runs')
    .values({
      job_name: job.name,
      started_at: startedAt,
      finished_at: new Date(),
      outcome,
      error_code: errorCode,
    })
    .execute()
    .catch((error: unknown) =>
      deps.logger.warn({ job: job.name, errorCode: errorCodeOf(error) }, 'job run not recorded'),
    );
  emitMetric(deps.logger, 'JobRun', 1, 'Count', { Job: job.name, Outcome: outcome });
  return outcome;
}
