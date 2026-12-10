import { sql, type Kysely } from 'kysely';

/** Tabelas da plataforma (U1). Sem dados pessoais: o outbox guarda só IDs e valores de status (R5.4). */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('outbox_events')
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('type', 'text', (col) => col.notNull())
    .addColumn('aggregate_id', 'text', (col) => col.notNull())
    .addColumn('payload', 'jsonb', (col) => col.notNull())
    .addColumn('status', 'text', (col) =>
      col.notNull().check(sql`status IN ('PENDENTE', 'ENTREGUE', 'FALHOU')`),
    )
    .addColumn('attempts', 'integer', (col) =>
      col
        .notNull()
        .defaultTo(0)
        .check(sql`attempts >= 0`),
    )
    .addColumn('next_attempt_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('last_error', 'text')
    .addColumn('correlation_id', 'text')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('delivered_at', 'timestamptz')
    .execute();

  await db.schema
    .createIndex('outbox_events_due_idx')
    .on('outbox_events')
    .columns(['status', 'next_attempt_at'])
    .where(sql.ref('status'), '=', 'PENDENTE')
    .execute();
  await db.schema
    .createIndex('outbox_events_aggregate_idx')
    .on('outbox_events')
    .columns(['aggregate_id', 'created_at'])
    .execute();

  await db.schema
    .createTable('job_runs')
    .addColumn('id', 'bigserial', (col) => col.primaryKey())
    .addColumn('job_name', 'text', (col) => col.notNull())
    .addColumn('started_at', 'timestamptz', (col) => col.notNull())
    .addColumn('finished_at', 'timestamptz', (col) => col.notNull())
    .addColumn('outcome', 'text', (col) =>
      col.notNull().check(sql`outcome IN ('OK', 'FALHOU', 'PULADA_SEM_TRAVA')`),
    )
    .addColumn('error_code', 'text')
    .execute();
  await db.schema
    .createIndex('job_runs_job_started_idx')
    .on('job_runs')
    .columns(['job_name', 'started_at'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('job_runs').execute();
  await db.schema.dropTable('outbox_events').execute();
}
