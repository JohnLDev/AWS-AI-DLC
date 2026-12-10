import { bootstrap, startDeepHealthMetric } from './bootstrap';
import { createHttpApp } from '../platform/http/app';
import { healthRoutes } from '../platform/http/health';
import { checkPostgres } from '../platform/db/database';
import { composeApi } from '../composition/api';
import type { Kysely } from 'kysely';
import type { Database } from '../modules/database';

async function main(): Promise<void> {
  const runtime = await bootstrap('api');
  const { config, logger, pool, db } = runtime;

  const composition = await composeApi({ config, db: db as unknown as Kysely<Database>, logger });
  const app = createHttpApp({
    logger,
    routes: [...healthRoutes(() => checkPostgres(pool)), ...composition.routes],
    authenticators: composition.authenticators,
    middlewares: composition.middlewares,
    rawBodyRoutes: composition.rawBodyRoutes,
  });

  const server = app.listen(config.port, () => logger.info({ port: config.port }, 'api listening'));
  const healthTimer = startDeepHealthMetric(runtime);

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'shutting down');
    clearInterval(healthTimer);
    server.close(() => {
      void db.destroy().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

void main();
