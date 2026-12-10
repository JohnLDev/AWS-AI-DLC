import { loadConfig } from '../src/platform/config';
import { createDatabase, createPool } from '../src/platform/db/database';

/**
 * RB-06: volta eventos FALHOU para PENDENTE com attempts = 0.
 * Uso: npm run outbox:reprocess -- --operator <nome> <id> [<id> ...]
 * Roda só pelo pipeline. Registra quem executou, quando e quais eventos foram afetados.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseArgs(argv: string[]): { operator: string; ids: string[] } {
  const operatorIndex = argv.indexOf('--operator');
  const operator = operatorIndex >= 0 ? argv[operatorIndex + 1] : undefined;
  if (!operator) throw new Error('--operator is required');
  const ids = argv.filter((arg, i) => i !== operatorIndex && i !== operatorIndex + 1);
  if (ids.length === 0 || ids.some((id) => !UUID.test(id)))
    throw new Error('provide one or more event ids (UUID)');
  return { operator, ids };
}

async function main(): Promise<void> {
  const { operator, ids } = parseArgs(process.argv.slice(2));
  const config = await loadConfig({ ...process.env, SERVICE_NAME: 'worker' });
  const db = createDatabase(
    createPool({ ...config.database, poolMax: 1, applicationName: 'kyc-outbox-reprocess' }),
  );
  try {
    const updated = await db
      .updateTable('outbox_events')
      .set({ status: 'PENDENTE', attempts: 0, next_attempt_at: new Date(), last_error: null })
      .where('id', 'in', ids)
      .where('status', '=', 'FALHOU')
      .returning('id')
      .execute();
    console.log(
      JSON.stringify({
        message: 'outbox events reprocessed',
        operator,
        executedAt: new Date().toISOString(),
        requested: ids,
        reprocessed: updated.map((row) => row.id),
      }),
    );
  } finally {
    await db.destroy();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(
      JSON.stringify({
        message: 'reprocess failed',
        error: error instanceof Error ? error.message : 'UNKNOWN',
      }),
    );
    process.exit(1);
  });
}
