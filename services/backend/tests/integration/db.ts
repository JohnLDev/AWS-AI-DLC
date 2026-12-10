import { Pool } from 'pg';
import { createDatabase } from '../../src/platform/db/database';
import { migrateToLatest } from '../../src/platform/db/migrate';
import { sql } from 'kysely';

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://kyc:kyc_local_only@localhost:5432/kyc';

export async function databaseAvailable(): Promise<boolean> {
  const pool = new Pool({ connectionString: TEST_DATABASE_URL, connectionTimeoutMillis: 2_000, max: 1 });
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await pool.end();
  }
}

export async function setupDatabase() {
  const pool = new Pool({ connectionString: TEST_DATABASE_URL, max: 10 });
  const db = createDatabase(pool);
  await migrateToLatest(db as never);
  await sql`TRUNCATE outbox_events, job_runs`.execute(db);
  return { pool, db };
}
