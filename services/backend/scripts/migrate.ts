import { loadConfig } from '../src/platform/config';
import { createDatabase, createPool } from '../src/platform/db/database';
import { migrateToLatest } from '../src/platform/db/migrate';

/** Roda as migrações pendentes. No pipeline, roda antes do deploy (NFR Design 1.5). */
async function main(): Promise<void> {
  const config = await loadConfig({ ...process.env, SERVICE_NAME: 'worker' });
  const pool = createPool({ ...config.database, poolMax: 1, applicationName: 'kyc-migrate' });
  const db = createDatabase(pool);
  try {
    const { applied } = await migrateToLatest(db as never);
    console.log(JSON.stringify({ message: 'migrations applied', applied }));
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(
    JSON.stringify({ message: 'migration failed', error: error instanceof Error ? error.name : 'UNKNOWN' }),
  );
  process.exit(1);
});
