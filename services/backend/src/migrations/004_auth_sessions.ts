import { sql, type Kysely } from 'kysely';

/**
 * Tabelas da U4 (domain-entities.md, E14 e E15). Migração aditiva, compatível com a versão anterior.
 * Nenhuma delas guarda dado pessoal em claro: o CPF aparece só como HMAC e o refresh token só como SHA-256.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('login_lockouts')
    .addColumn('cpf_key', 'text', (c) => c.primaryKey())
    .addColumn('consecutive_failures', 'integer', (c) =>
      c
        .notNull()
        .defaultTo(0)
        .check(sql`consecutive_failures BETWEEN 0 AND 3`),
    )
    .addColumn('level', 'integer', (c) =>
      c
        .notNull()
        .defaultTo(0)
        .check(sql`level BETWEEN 0 AND 9`),
    )
    .addColumn('locked_until', 'timestamptz')
    .addColumn('last_failure_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('login_lockouts_last_failure_idx')
    .on('login_lockouts')
    .column('last_failure_at')
    .execute();

  await db.schema
    .createTable('refresh_token_families')
    .addColumn('token_hash', 'text', (c) => c.primaryKey())
    .addColumn('family_id', 'uuid', (c) => c.notNull())
    .addColumn('account_id', 'uuid', (c) => c.notNull().references('accounts.id'))
    // Início da família (login ou primeira renovação de um token anterior à U4): base dos 7 dias de retenção.
    .addColumn('family_started_at', 'timestamptz', (c) => c.notNull())
    .addColumn('issued_at', 'timestamptz', (c) => c.notNull())
    .addColumn('replaced_at', 'timestamptz')
    .addColumn('revoked_at', 'timestamptz')
    .execute();
  await db.schema
    .createIndex('refresh_token_families_family_idx')
    .on('refresh_token_families')
    .column('family_id')
    .execute();
  await db.schema
    .createIndex('refresh_token_families_account_idx')
    .on('refresh_token_families')
    .column('account_id')
    .execute();
  await db.schema
    .createIndex('refresh_token_families_started_idx')
    .on('refresh_token_families')
    .column('family_started_at')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of ['refresh_token_families', 'login_lockouts']) {
    await sql`DROP TABLE IF EXISTS ${sql.table(table)} CASCADE`.execute(db);
  }
}
