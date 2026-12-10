import { readFileSync } from 'node:fs';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool, types, type PoolConfig } from 'pg';

// Colunas `date` (OID 1082) chegam como texto AAAA-MM-DD, sem conversão de fuso (datas de calendário, R8).
types.setTypeParser(1082, (value: string) => value);
import type { PlatformDatabase } from './schema';

export const STATEMENT_TIMEOUT_MS = 2_000;
export const DEEP_HEALTH_TIMEOUT_MS = 500;

export interface DatabaseOptions {
  url: string;
  ssl: boolean;
  sslCaPath?: string;
  poolMax: number;
  applicationName: string;
}

/** U1-NFR-SEG-01: TLS com verificação do certificado quando `ssl` está ligado (RDS). */
export function poolConfig(options: DatabaseOptions): PoolConfig {
  return {
    connectionString: options.url,
    max: options.poolMax,
    application_name: options.applicationName,
    statement_timeout: STATEMENT_TIMEOUT_MS,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    ssl: options.ssl
      ? {
          rejectUnauthorized: true,
          ...(options.sslCaPath ? { ca: readFileSync(options.sslCaPath, 'utf8') } : {}),
        }
      : false,
  };
}

export function createPool(options: DatabaseOptions): Pool {
  return new Pool(poolConfig(options));
}

export function createDatabase<DB extends PlatformDatabase = PlatformDatabase>(pool: Pool): Kysely<DB> {
  return new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
}

/** R4.2: consulta simples com timeout curto. */
export async function checkPostgres(pool: Pool, timeoutMs = DEEP_HEALTH_TIMEOUT_MS): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  const probe = pool
    .query('SELECT 1')
    .then(() => true)
    .catch(() => false);
  try {
    return await Promise.race([probe, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

export { sql };
