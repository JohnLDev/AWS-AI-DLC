import { Pool } from 'pg';
import { bootstrap, startDeepHealthMetric } from './bootstrap';
import { OutboxDispatcher } from '../platform/outbox/dispatcher';
import { JobScheduler } from '../platform/jobs/scheduler';
import { runJobOnce } from '../platform/jobs/runner';
import { poolConfig } from '../platform/db/database';
import type { JobDefinition } from '../platform/jobs/types';
import type { OutboxConsumer } from '../platform/outbox/types';
import { composeWorkerJobs } from '../composition/worker';
import type { Kysely } from 'kysely';
import type { Database } from '../modules/database';

const BACKLOG_METRIC_INTERVAL_MS = 60_000;

async function main(): Promise<void> {
  const runtime = await bootstrap('worker');
  const { config, logger, db } = runtime;

  // As fatias U2 a U4 registram consumidores e rotinas aqui.
  const consumers: Record<string, OutboxConsumer> = {};
  const jobs: JobDefinition[] = await composeWorkerJobs({
    config,
    db: db as unknown as Kysely<Database>,
    logger,
  });

  // Conexões dedicadas às travas: uma por rotina, fora do pool da aplicação (NFR Design 1.3).
  const lockPool = new Pool({
    ...poolConfig({ ...config.database, applicationName: 'kyc-worker-locks' }),
    max: Math.max(jobs.length, 1),
  });

  const dispatcher = new OutboxDispatcher({ db, logger, consumers });
  const scheduler = new JobScheduler(jobs, (job) => runJobOnce(job, { db, lockPool, logger }));
  dispatcher.start();
  scheduler.start();
  const healthTimer = startDeepHealthMetric(runtime);
  const backlogTimer = setInterval(
    () => void dispatcher.publishBacklogMetrics().catch(() => undefined),
    BACKLOG_METRIC_INTERVAL_MS,
  );
  logger.info({ consumers: Object.keys(consumers), jobs: jobs.map((j) => j.name) }, 'worker started');

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'shutting down');
    dispatcher.stop();
    scheduler.stop();
    clearInterval(healthTimer);
    clearInterval(backlogTimer);
    void Promise.allSettled([db.destroy(), lockPool.end()]).finally(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

void main();
