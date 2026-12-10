import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '../../../database';
import type { PlatformDatabase } from '../../../../platform/db/schema';
import { addOutboxEvent } from '../../../../platform/outbox/writer';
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
  AccountState,
  AccountStatusTx,
  AccountStatusUnitOfWork,
  IdentityIntentRepository,
  LockedAccount,
  StatusChange,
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

  async findHome(accountId: string): Promise<{ status: AccountStatus; fullName: string } | null> {
    const row = await this.db
      .selectFrom('accounts')
      .select(['status', 'full_name'])
      .where('id', '=', accountId)
      .executeTakeFirst();
    return row ? { status: row.status as AccountStatus, fullName: row.full_name } : null;
  }

  async findStatus(accountId: string): Promise<AccountStatus | null> {
    const row = await this.db
      .selectFrom('accounts')
      .select('status')
      .where('id', '=', accountId)
      .executeTakeFirst();
    return (row?.status as AccountStatus | undefined) ?? null;
  }

  async findState(accountId: string): Promise<AccountState | null> {
    const row = await this.db
      .selectFrom('accounts')
      .select(['id', 'status', 'kyc_retry_count'])
      .where('id', '=', accountId)
      .executeTakeFirst();
    return row ? { id: row.id, status: row.status as AccountStatus, retryCount: row.kyc_retry_count } : null;
  }

  lastDeclinedAt(accountId: string): Promise<Date | null> {
    return queryLastDeclinedAt(this.db, accountId);
  }
}

async function queryLastDeclinedAt(
  db: Kysely<Database> | Transaction<Database>,
  accountId: string,
): Promise<Date | null> {
  const row = await db
    .selectFrom('account_status_history')
    .select(sql<Date | null>`max(occurred_at)`.as('declined_at'))
    .where('account_id', '=', accountId)
    .where('to_status', '=', 'NEGADA')
    .executeTakeFirst();
  return row?.declined_at ?? null;
}

/**
 * Transação que muda o status da conta (R-STS-04): a conta é bloqueada primeiro e `changeStatus` grava o novo
 * status, a linha do histórico e o evento do outbox juntos. O módulo `kyc` estende esta classe.
 */
export class PgAccountStatusTx implements AccountStatusTx {
  constructor(protected readonly trx: Transaction<Database>) {}

  async lockAccount(accountId: string): Promise<LockedAccount | null> {
    const row = await this.trx
      .selectFrom('accounts')
      .select(['id', 'status', 'kyc_retry_count', 'cpf'])
      .where('id', '=', accountId)
      .forUpdate()
      .executeTakeFirst();
    return row
      ? { id: row.id, status: row.status as AccountStatus, retryCount: row.kyc_retry_count, cpf: row.cpf }
      : null;
  }

  async changeStatus(change: StatusChange): Promise<void> {
    const updated = await this.trx
      .updateTable('accounts')
      .set((eb) => ({
        status: change.to,
        updated_at: change.now,
        ...(change.incrementRetry ? { kyc_retry_count: eb('kyc_retry_count', '+', 1) } : {}),
      }))
      .where('id', '=', change.accountId)
      .where('status', '=', change.from)
      .executeTakeFirst();
    if (Number(updated.numUpdatedRows) !== 1) throw new Error('account status changed concurrently');
    await this.trx
      .insertInto('account_status_history')
      .values({
        id: change.historyId,
        account_id: change.accountId,
        from_status: change.from,
        to_status: change.to,
        origin: change.origin,
        event_id: change.eventId,
        occurred_at: change.now,
      })
      .execute();
    // R5.1 da U1: o evento nasce na mesma transação. O payload não leva dado pessoal.
    await addOutboxEvent(
      this.trx as unknown as Transaction<PlatformDatabase>,
      {
        type: 'AccountStatusChanged',
        aggregateId: change.accountId,
        payload: { accountId: change.accountId, from: change.from, to: change.to },
      },
      change.now,
    );
  }

  lastDeclinedAt(accountId: string): Promise<Date | null> {
    return queryLastDeclinedAt(this.trx, accountId);
  }
}

export class PgAccountStatusUnitOfWork implements AccountStatusUnitOfWork {
  constructor(private readonly db: Kysely<Database>) {}

  run<T>(work: (tx: AccountStatusTx) => Promise<T>): Promise<T> {
    return this.db.transaction().execute((trx) => work(new PgAccountStatusTx(trx)));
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
