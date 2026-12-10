import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../../../database';
import type { StoredConsentRecord } from '../../../consent/domain/record';
import {
  CpfAlreadyRegisteredError,
  type AccountStatus,
  type NewAccount,
  type StatusHistoryEntry,
} from '../../domain/account';
import type {
  AccountCreationTx,
  AccountCreationUnitOfWork,
  AccountRepository,
  IdentityIntentRepository,
} from '../../application/ports';

const UNIQUE_VIOLATION = '23505';

function isCpfUniqueViolation(error: unknown): boolean {
  const pg = error as { code?: string; constraint?: string } | undefined;
  return pg?.code === UNIQUE_VIOLATION && pg.constraint === 'accounts_cpf_key';
}

export class PgAccountRepository implements AccountRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async existsByCpf(cpf: string): Promise<boolean> {
    return (await this.findIdByCpf(cpf)) !== null;
  }

  async findIdByCpf(cpf: string): Promise<string | null> {
    const row = await this.db.selectFrom('accounts').select('id').where('cpf', '=', cpf).executeTakeFirst();
    return row?.id ?? null;
  }

  async findStatus(accountId: string): Promise<AccountStatus | null> {
    const row = await this.db
      .selectFrom('accounts')
      .select('status')
      .where('id', '=', accountId)
      .executeTakeFirst();
    return (row?.status as AccountStatus | undefined) ?? null;
  }
}

class PgAccountCreationTx implements AccountCreationTx {
  constructor(private readonly trx: Transaction<Database>) {}

  async insertAccount(account: NewAccount): Promise<void> {
    const { personalData: p, address: a } = account;
    try {
      await this.trx
        .insertInto('accounts')
        .values({
          id: account.id,
          cpf: p.cpf,
          full_name: p.fullName,
          birth_date: p.birthDate,
          email: p.email,
          monthly_income_cents: p.monthlyIncomeCents,
          cep: a.cep,
          street: a.street,
          number: a.number,
          complement: a.complement ?? null,
          district: a.district,
          city: a.city,
          uf: a.uf,
          phone_e164: account.phone,
          phone_verified_at: account.phoneVerifiedAt,
          status: account.status,
          created_at: account.createdAt,
          updated_at: account.createdAt,
        })
        .execute();
    } catch (error) {
      if (isCpfUniqueViolation(error)) throw new CpfAlreadyRegisteredError();
      throw error;
    }
  }

  async insertStatusHistory(entry: StatusHistoryEntry): Promise<void> {
    await this.trx
      .insertInto('account_status_history')
      .values({
        id: entry.id,
        account_id: entry.accountId,
        from_status: entry.fromStatus,
        to_status: entry.toStatus,
        origin: entry.origin,
        event_id: entry.eventId,
        occurred_at: entry.occurredAt,
      })
      .execute();
  }

  async insertConsentRecords(records: StoredConsentRecord[]): Promise<void> {
    if (records.length === 0) return;
    await this.trx
      .insertInto('consent_records')
      .values(
        records.map((r) => ({
          id: r.id,
          account_id: r.accountId,
          document_type: r.documentType,
          document_version: r.documentVersion,
          document_hash: r.documentHash,
          accepted_at: r.acceptedAt,
          record_hash: r.recordHash,
          record_hash_version: r.recordHashVersion,
        })),
      )
      .execute();
  }

  async completeDraft(draftId: string, accountId: string, now: Date): Promise<void> {
    await this.trx
      .updateTable('registration_drafts')
      .set({
        completed_at: now,
        account_id: accountId,
        updated_at: now,
        cpf: null,
        full_name: null,
        birth_date: null,
        email: null,
        monthly_income_cents: null,
        cep: null,
        street: null,
        number: null,
        complement: null,
        district: null,
        city: null,
        uf: null,
        phone_e164: null,
        phone_verified_at: null,
        consents: '[]',
      })
      .where('id', '=', draftId)
      .execute();
    await this.trx.deleteFrom('phone_verification_codes').where('draft_id', '=', draftId).execute();
  }

  async deleteIdentityIntent(accountId: string): Promise<void> {
    await this.trx.deleteFrom('identity_intents').where('account_id', '=', accountId).execute();
  }
}

export class PgAccountCreationUnitOfWork implements AccountCreationUnitOfWork {
  constructor(private readonly db: Kysely<Database>) {}

  run<T>(work: (tx: AccountCreationTx) => Promise<T>): Promise<T> {
    return this.db.transaction().execute((trx) => work(new PgAccountCreationTx(trx)));
  }
}

export class PgIdentityIntentRepository implements IdentityIntentRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async create(accountId: string, now: Date): Promise<void> {
    await this.db.insertInto('identity_intents').values({ account_id: accountId, created_at: now }).execute();
  }

  async delete(accountId: string): Promise<void> {
    await this.db.deleteFrom('identity_intents').where('account_id', '=', accountId).execute();
  }

  async findStale(createdBefore: Date, limit: number) {
    const rows = await this.db
      .selectFrom('identity_intents')
      .select(['account_id', 'failed_attempts'])
      .where('created_at', '<', createdBefore)
      .orderBy('created_at')
      .limit(limit)
      .execute();
    return rows.map((row) => ({ accountId: row.account_id, failedAttempts: row.failed_attempts }));
  }

  async recordFailure(accountId: string): Promise<number> {
    const row = await this.db
      .updateTable('identity_intents')
      .set((eb) => ({ failed_attempts: eb('failed_attempts', '+', 1) }))
      .where('account_id', '=', accountId)
      .returning('failed_attempts')
      .executeTakeFirst();
    return row?.failed_attempts ?? 0;
  }
}
