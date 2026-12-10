import { createHash } from 'node:crypto';
import { sql, type Kysely } from 'kysely';

/**
 * Tabelas da U2 (domain-entities.md). Migração aditiva, compatível com a versão anterior.
 * Aceites, documentos e histórico são só de inserção (R-CON-06), garantido por gatilhos.
 */

const TERMS_V1 = `TERMOS DE USO (TEXTO DE EXEMPLO DO WORKSHOP, versão 1.0.0)

1. Este texto é um exemplo criado para o workshop AI-DLC e não tem valor jurídico.
2. Ao abrir a conta, você declara que os dados informados são verdadeiros.
3. A conta só é liberada depois da validação de identidade.
4. O conteúdo jurídico real será definido pelo jurídico antes de produção.`;

const PRIVACY_V1 = `POLÍTICA DE PRIVACIDADE (TEXTO DE EXEMPLO DO WORKSHOP, versão 1.0.0)

1. Este texto é um exemplo criado para o workshop AI-DLC e não tem valor jurídico.
2. Coletamos nome, CPF, data de nascimento, e-mail, renda, endereço e celular para abrir a conta.
3. As imagens do documento e da selfie ficam com o provedor de validação de identidade.
4. O conteúdo jurídico real será definido pelo jurídico antes de produção.`;

export const SAMPLE_DOCUMENTS = [
  { document_type: 'TERMS_OF_USE', version: '1.0.0', title: 'Termos de uso', content: TERMS_V1 },
  {
    document_type: 'PRIVACY_POLICY',
    version: '1.0.0',
    title: 'Política de privacidade',
    content: PRIVACY_V1,
  },
] as const;

const IMMUTABLE_TABLES = ['consent_documents', 'consent_records', 'account_status_history'] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('registration_drafts')
    .addColumn('id', 'uuid', (c) => c.primaryKey())
    .addColumn('token_hash', 'text', (c) => c.notNull().unique())
    .addColumn('cpf', 'text')
    .addColumn('full_name', 'text')
    .addColumn('birth_date', 'date')
    .addColumn('email', 'text')
    .addColumn('monthly_income_cents', 'bigint')
    .addColumn('cep', 'text')
    .addColumn('street', 'text')
    .addColumn('number', 'text')
    .addColumn('complement', 'text')
    .addColumn('district', 'text')
    .addColumn('city', 'text')
    .addColumn('uf', 'text')
    .addColumn('phone_e164', 'text')
    .addColumn('phone_verified_at', 'timestamptz')
    .addColumn('consents', 'jsonb', (c) => c.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('expires_at', 'timestamptz', (c) => c.notNull())
    .addColumn('completed_at', 'timestamptz')
    .addColumn('account_id', 'uuid')
    .execute();
  await db.schema
    .createIndex('registration_drafts_expires_idx')
    .on('registration_drafts')
    .column('expires_at')
    .execute();

  await db.schema
    .createTable('phone_verification_codes')
    .addColumn('id', 'uuid', (c) => c.primaryKey())
    .addColumn('draft_id', 'uuid', (c) =>
      c.notNull().references('registration_drafts.id').onDelete('cascade'),
    )
    .addColumn('phone_e164', 'text', (c) => c.notNull())
    .addColumn('code_hash', 'text', (c) => c.notNull())
    .addColumn('attempts', 'integer', (c) =>
      c
        .notNull()
        .defaultTo(0)
        .check(sql`attempts BETWEEN 0 AND 5`),
    )
    .addColumn('expires_at', 'timestamptz', (c) => c.notNull())
    .addColumn('consumed_at', 'timestamptz')
    .addColumn('invalidated_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('phone_codes_draft_idx')
    .on('phone_verification_codes')
    .columns(['draft_id', 'created_at'])
    .execute();
  await db.schema
    .createIndex('phone_codes_phone_idx')
    .on('phone_verification_codes')
    .columns(['phone_e164', 'created_at'])
    .execute();

  await db.schema
    .createTable('consent_documents')
    .addColumn('document_type', 'text', (c) =>
      c.notNull().check(sql`document_type IN ('TERMS_OF_USE', 'PRIVACY_POLICY')`),
    )
    .addColumn('version', 'text', (c) => c.notNull())
    .addColumn('title', 'text', (c) => c.notNull())
    .addColumn('content', 'text', (c) => c.notNull())
    .addColumn('content_hash', 'text', (c) => c.notNull())
    .addColumn('published_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('consent_documents_pk', ['document_type', 'version'])
    .execute();

  await db.schema
    .createTable('consent_document_current')
    .addColumn('document_type', 'text', (c) => c.primaryKey())
    .addColumn('version', 'text', (c) => c.notNull())
    .addForeignKeyConstraint(
      'consent_document_current_fk',
      ['document_type', 'version'],
      'consent_documents',
      ['document_type', 'version'],
    )
    .execute();

  await db.schema
    .createTable('accounts')
    .addColumn('id', 'uuid', (c) => c.primaryKey())
    .addColumn('cpf', 'text', (c) => c.notNull())
    .addColumn('full_name', 'text', (c) => c.notNull())
    .addColumn('birth_date', 'date', (c) => c.notNull())
    .addColumn('email', 'text', (c) => c.notNull())
    .addColumn('monthly_income_cents', 'bigint', (c) => c.notNull())
    .addColumn('cep', 'text', (c) => c.notNull())
    .addColumn('street', 'text', (c) => c.notNull())
    .addColumn('number', 'text', (c) => c.notNull())
    .addColumn('complement', 'text')
    .addColumn('district', 'text', (c) => c.notNull())
    .addColumn('city', 'text', (c) => c.notNull())
    .addColumn('uf', 'text', (c) => c.notNull())
    .addColumn('phone_e164', 'text', (c) => c.notNull())
    .addColumn('phone_verified_at', 'timestamptz', (c) => c.notNull())
    .addColumn('status', 'text', (c) =>
      c.notNull().check(sql`status IN ('AGUARDANDO_VALIDACAO', 'EM_ANALISE', 'APROVADA', 'NEGADA')`),
    )
    .addColumn('kyc_retry_count', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('accounts_cpf_key', ['cpf'])
    .execute();

  await db.schema
    .createTable('consent_records')
    .addColumn('id', 'uuid', (c) => c.primaryKey())
    .addColumn('account_id', 'uuid', (c) => c.notNull().references('accounts.id'))
    .addColumn('document_type', 'text', (c) => c.notNull())
    .addColumn('document_version', 'text', (c) => c.notNull())
    .addColumn('document_hash', 'text', (c) => c.notNull())
    .addColumn('accepted_at', 'timestamptz', (c) => c.notNull())
    .addColumn('record_hash', 'text', (c) => c.notNull())
    .addColumn('record_hash_version', 'integer', (c) => c.notNull())
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addForeignKeyConstraint(
      'consent_records_document_fk',
      ['document_type', 'document_version'],
      'consent_documents',
      ['document_type', 'version'],
    )
    .execute();
  await db.schema
    .createIndex('consent_records_account_idx')
    .on('consent_records')
    .column('account_id')
    .execute();

  await db.schema
    .createTable('account_status_history')
    .addColumn('id', 'uuid', (c) => c.primaryKey())
    .addColumn('account_id', 'uuid', (c) => c.notNull().references('accounts.id'))
    .addColumn('from_status', 'text')
    .addColumn('to_status', 'text', (c) => c.notNull())
    .addColumn('origin', 'text', (c) =>
      c
        .notNull()
        .check(sql`origin IN ('cadastro', 'webhook', 'consulta_periodica', 'mock', 'nova_tentativa')`),
    )
    .addColumn('event_id', 'text')
    .addColumn('occurred_at', 'timestamptz', (c) => c.notNull())
    .execute();
  await db.schema
    .createIndex('status_history_account_idx')
    .on('account_status_history')
    .columns(['account_id', 'occurred_at'])
    .execute();

  await db.schema
    .createTable('rate_limit_counters')
    .addColumn('bucket', 'text', (c) => c.notNull())
    .addColumn('subject_hash', 'text', (c) => c.notNull())
    .addColumn('window_start', 'timestamptz', (c) => c.notNull())
    .addColumn('count', 'integer', (c) => c.notNull())
    .addPrimaryKeyConstraint('rate_limit_counters_pk', ['bucket', 'subject_hash', 'window_start'])
    .execute();
  await db.schema
    .createIndex('rate_limit_window_idx')
    .on('rate_limit_counters')
    .column('window_start')
    .execute();

  await db.schema
    .createTable('identity_intents')
    .addColumn('account_id', 'uuid', (c) => c.primaryKey())
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('failed_attempts', 'integer', (c) => c.notNull().defaultTo(0))
    .execute();
  await db.schema
    .createIndex('identity_intents_created_idx')
    .on('identity_intents')
    .column('created_at')
    .execute();

  // Imutabilidade (NFR Design U2, seção 5): linha e TRUNCATE.
  await sql`CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'table % is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege'; END $$`.execute(
    db,
  );
  for (const table of IMMUTABLE_TABLES) {
    await sql`CREATE TRIGGER ${sql.raw(`${table}_no_update_delete`)} BEFORE UPDATE OR DELETE ON ${sql.table(table)}
      FOR EACH ROW EXECUTE FUNCTION forbid_mutation()`.execute(db);
    await sql`CREATE TRIGGER ${sql.raw(`${table}_no_truncate`)} BEFORE TRUNCATE ON ${sql.table(table)}
      FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation()`.execute(db);
  }

  // Documentos de exemplo publicados (FR-05).
  for (const doc of SAMPLE_DOCUMENTS) {
    const contentHash = createHash('sha256').update(doc.content, 'utf8').digest('hex');
    await sql`INSERT INTO consent_documents (document_type, version, title, content, content_hash)
      VALUES (${doc.document_type}, ${doc.version}, ${doc.title}, ${doc.content}, ${contentHash})`.execute(
      db,
    );
    await sql`INSERT INTO consent_document_current (document_type, version) VALUES (${doc.document_type}, ${doc.version})`.execute(
      db,
    );
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of [
    'identity_intents',
    'rate_limit_counters',
    'account_status_history',
    'consent_records',
    'accounts',
    'consent_document_current',
    'consent_documents',
    'phone_verification_codes',
    'registration_drafts',
  ]) {
    await sql`DROP TABLE IF EXISTS ${sql.table(table)} CASCADE`.execute(db);
  }
  await sql`DROP FUNCTION IF EXISTS forbid_mutation()`.execute(db);
}
