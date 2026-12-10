import { bootstrap, startDeepHealthMetric } from './bootstrap';
import { createHttpApp } from '../platform/http/app';
import { healthRoutes } from '../platform/http/health';
import { checkPostgres } from '../platform/db/database';

async function main(): Promise<void> {
  const runtime = await bootstrap('api');
  const { config, logger, pool, db } = runtime;

  const app = createHttpApp({
    logger,
    routes: [...healthRoutes(() => checkPostgres(pool))],
    // As fatias U2 a U4 registram rotas e autenticadores aqui.
    authenticators: {},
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
