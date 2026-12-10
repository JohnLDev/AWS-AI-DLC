import type { Logger } from 'pino';
import { loadConfig, StartupRefusedError, type AppConfig } from '../platform/config';
import { checkPostgres, createDatabase, createPool } from '../platform/db/database';
import { createLogger } from '../platform/observability/logger';
import { emitMetric } from '../platform/observability/metrics';
import type { Pool } from 'pg';
import type { Kysely } from 'kysely';
import type { PlatformDatabase } from '../platform/db/schema';

export const DEEP_HEALTH_METRIC_INTERVAL_MS = 60_000;

export interface Runtime {
  config: AppConfig;
  logger: Logger;
  pool: Pool;
  db: Kysely<PlatformDatabase>;
}

/** Fluxo F1, passos 1 a 6. Em caso de recusa, registra CONFIG_STARTUP_REFUSED e encerra (R1.2). */
export async function bootstrap(service: 'api' | 'worker'): Promise<Runtime> {
  const bootLogger = createLogger({
    service,
    level: process.env.LOG_LEVEL ?? 'info',
    version: process.env.APP_VERSION ?? 'dev',
  });
  let config: AppConfig;
  try {
    config = await loadConfig({ ...process.env, SERVICE_NAME: service });
  } catch (error) {
    if (error instanceof StartupRefusedError) {
      bootLogger.fatal(
        { code: error.code, reason: error.reason, detail: error.message },
        'CONFIG_STARTUP_REFUSED',
      );
    } else {
      bootLogger.fatal(
        { code: 'CONFIG_STARTUP_REFUSED', reason: 'CONFIG_LOAD_FAILED' },
        'CONFIG_STARTUP_REFUSED',
      );
    }
    process.exit(1);
  }

  const logger = createLogger({ service, level: config.logLevel, version: config.version });
  installProcessHandlers(logger);
  const pool = createPool({ ...config.database, applicationName: `kyc-${service}` });
  pool.on('error', (error) => logger.error({ err: error }, 'idle database client error'));
  const db = createDatabase(pool);

  // R1.5: ambiente e mocks ligados, sem segredos.
  logger.info(
    { appEnv: config.appEnv, activeMocks: config.activeMocks, poolMax: config.database.poolMax },
    'startup',
  );
  return { config, logger, pool, db };
}

export function startDeepHealthMetric(runtime: Runtime): NodeJS.Timeout {
  const publish = async () => {
    const ok = await checkPostgres(runtime.pool);
    emitMetric(runtime.logger, 'DeepHealthPostgres', ok ? 1 : 0, 'Count');
  };
  void publish();
  return setInterval(() => void publish(), DEEP_HEALTH_METRIC_INTERVAL_MS);
}

/** U1-NFR-CON-05: nenhuma rejeição sem tratamento; erro fatal encerra a task e o ECS sobe outra. */
function installProcessHandlers(logger: Logger): void {
  process.on('unhandledRejection', (reason) => {
    logger.fatal({ err: reason }, 'unhandled promise rejection');
    process.exit(1);
  });
  process.on('uncaughtException', (error) => {
    logger.fatal({ err: error }, 'uncaught exception');
    process.exit(1);
  });
}
