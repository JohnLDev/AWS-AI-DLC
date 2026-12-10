import { sql, type Kysely } from 'kysely';

/**
 * Tabelas da U3 (domain-entities.md, E9 a E11). Migração aditiva, compatível com a versão anterior.
 * Não altera `accounts` nem o histórico de status. As tabelas novas não são imutáveis:
 * o histórico, que é a trilha de auditoria, já é (migração 002).
 */

const ACTIVE_SESSION_STATUSES = ['ABERTA', 'SDK_CONCLUIDO', 'EM_ANALISE'] as const;
const SESSION_STATUSES = [...ACTIVE_SESSION_STATUSES, 'RESOLVIDA', 'ENCERRADA', 'SUBSTITUIDA'] as const;
const EVENT_OUTCOMES = [
  'APPLIED',
  'NO_CHANGE',
  'SESSION_ENDED',
  'SESSION_UNKNOWN',
  'SESSION_SUPERSEDED',
  'VENDOR_MISMATCH',
  'INVALID_TRANSITION',
  'IGNORED_STATUS',
] as const;

const inList = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(', '));

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('kyc_sessions')
    .addColumn('id', 'uuid', (c) => c.primaryKey())
    .addColumn('account_id', 'uuid', (c) => c.notNull().references('accounts.id'))
    .addColumn('provider', 'text', (c) => c.notNull().check(sql`provider IN ('didit', 'mock')`))
    .addColumn('provider_session_id', 'text', (c) => c.notNull())
    .addColumn('status', 'text', (c) => c.notNull().check(sql`status IN (${inList(SESSION_STATUSES)})`))
    .addColumn('provider_status', 'text')
    .addColumn('attempt', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('sdk_finished_at', 'timestamptz')
    .addColumn('in_review_at', 'timestamptz')
    .addColumn('last_polled_at', 'timestamptz')
    .addColumn('resolved_at', 'timestamptz')
    .addColumn('poll_stopped_at', 'timestamptz')
    .addUniqueConstraint('kyc_sessions_provider_session_key', ['provider', 'provider_session_id'])
    .execute();

  // Uma sessão ativa por conta, mesmo com duas requisições simultâneas (R-SES-01).
  await sql`CREATE UNIQUE INDEX kyc_sessions_one_active_idx ON kyc_sessions (account_id)
    WHERE status IN (${inList(ACTIVE_SESSION_STATUSES)})`.execute(db);
  await db.schema.createIndex('kyc_sessions_account_idx').on('kyc_sessions').column('account_id').execute();
  await db.schema
    .createIndex('kyc_sessions_status_sdk_idx')
    .on('kyc_sessions')
    .columns(['status', 'sdk_finished_at'])
    .execute();
  await db.schema
    .createIndex('kyc_sessions_status_created_idx')
    .on('kyc_sessions')
    .columns(['status', 'created_at'])
    .execute();

  await db.schema
    .createTable('kyc_processed_events')
    .addColumn('event_id', 'text', (c) => c.primaryKey())
    .addColumn('session_id', 'uuid', (c) => c.references('kyc_sessions.id'))
    .addColumn('source', 'text', (c) =>
      c.notNull().check(sql`source IN ('webhook', 'consulta_periodica', 'mock')`),
    )
    .addColumn('provider_status', 'text', (c) => c.notNull())
    .addColumn('outcome', 'text', (c) => c.notNull().check(sql`outcome IN (${inList(EVENT_OUTCOMES)})`))
    .addColumn('received_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('kyc_processed_events_received_idx')
    .on('kyc_processed_events')
    .column('received_at')
    .execute();

  // Um token por conta, e um token pertence a uma conta só (esclarecimento 3 A).
  await db.schema
    .createTable('push_tokens')
    .addColumn('account_id', 'uuid', (c) => c.primaryKey().references('accounts.id'))
    .addColumn('token', 'text', (c) => c.notNull())
    .addColumn('platform', 'text', (c) => c.notNull().check(sql`platform IN ('ios', 'android')`))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('push_tokens_token_key', ['token'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of ['push_tokens', 'kyc_processed_events', 'kyc_sessions']) {
    await sql`DROP TABLE IF EXISTS ${sql.table(table)} CASCADE`.execute(db);
  }
}
