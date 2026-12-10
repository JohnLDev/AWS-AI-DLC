import type { Kysely, Selectable } from 'kysely';
import type { DocumentType } from '@kyc/shared';
import type { Database, PhoneVerificationCodesTable, RegistrationDraftsTable } from '../../../database';
import type { Draft, DraftConsent } from '../../domain/draft';
import type { PhoneCodeRecord, VerifyOutcome } from '../../domain/phone-code';
import type { DraftRepository, PhoneCodeRepository, PhoneCodeStats } from '../../application/ports';

function toDraft(row: Selectable<RegistrationDraftsTable>): Draft {
  const consents = (Array.isArray(row.consents) ? row.consents : []) as DraftConsent[];
  return {
    id: row.id,
    tokenHash: row.token_hash,
    personalData:
      row.cpf && row.full_name && row.birth_date && row.email && row.monthly_income_cents !== null
        ? {
            cpf: row.cpf,
            fullName: row.full_name,
            birthDate: row.birth_date,
            email: row.email,
            monthlyIncomeCents: Number(row.monthly_income_cents),
          }
        : null,
    address:
      row.cep && row.street && row.number && row.district && row.city && row.uf
        ? {
            cep: row.cep,
            street: row.street,
            number: row.number,
            complement: row.complement ?? undefined,
            district: row.district,
            city: row.city,
            uf: row.uf as never,
          }
        : null,
    phone: row.phone_e164,
    phoneVerifiedAt: row.phone_verified_at,
    consents: consents.map((c) => ({
      documentType: c.documentType as DocumentType,
      documentVersion: c.documentVersion,
      acceptedAt: c.acceptedAt,
    })),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at,
    completedAt: row.completed_at,
    accountId: row.account_id,
  };
}

function toRow(draft: Draft) {
  return {
    cpf: draft.personalData?.cpf ?? null,
    full_name: draft.personalData?.fullName ?? null,
    birth_date: draft.personalData?.birthDate ?? null,
    email: draft.personalData?.email ?? null,
    monthly_income_cents: draft.personalData?.monthlyIncomeCents ?? null,
    cep: draft.address?.cep ?? null,
    street: draft.address?.street ?? null,
    number: draft.address?.number ?? null,
    complement: draft.address?.complement ?? null,
    district: draft.address?.district ?? null,
    city: draft.address?.city ?? null,
    uf: draft.address?.uf ?? null,
    phone_e164: draft.phone,
    phone_verified_at: draft.phoneVerifiedAt,
    consents: JSON.stringify(draft.consents),
    updated_at: draft.updatedAt,
    expires_at: draft.expiresAt,
    completed_at: draft.completedAt,
    account_id: draft.accountId,
  };
}

export class PgDraftRepository implements DraftRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async create(draft: Draft): Promise<void> {
    await this.db
      .insertInto('registration_drafts')
      .values({ id: draft.id, token_hash: draft.tokenHash, created_at: draft.createdAt, ...toRow(draft) })
      .execute();
  }

  async findByTokenHash(tokenHash: string): Promise<Draft | null> {
    const row = await this.db
      .selectFrom('registration_drafts')
      .selectAll()
      .where('token_hash', '=', tokenHash)
      .executeTakeFirst();
    return row ? toDraft(row) : null;
  }

  async update(draft: Draft): Promise<void> {
    await this.db.updateTable('registration_drafts').set(toRow(draft)).where('id', '=', draft.id).execute();
  }

  async delete(id: string): Promise<void> {
    await this.db.deleteFrom('registration_drafts').where('id', '=', id).execute();
  }

  async deleteExpired(now: Date, completedBefore: Date, limit: number): Promise<number> {
    const result = await this.db
      .deleteFrom('registration_drafts')
      .where(
        'id',
        'in',
        this.db
          .selectFrom('registration_drafts')
          .select('id')
          .where((eb) =>
            eb.or([
              eb.and([eb('completed_at', 'is', null), eb('expires_at', '<=', now)]),
              eb('completed_at', '<', completedBefore),
            ]),
          )
          .limit(limit),
      )
      .executeTakeFirst();
    return Number(result.numDeletedRows);
  }
}

function toCode(row: Selectable<PhoneVerificationCodesTable>): PhoneCodeRecord {
  return {
    id: row.id,
    draftId: row.draft_id,
    phone: row.phone_e164,
    codeHash: row.code_hash,
    attempts: row.attempts,
    expiresAt: row.expires_at,
    consumedAt: row.consumed_at,
    invalidatedAt: row.invalidated_at,
    createdAt: row.created_at,
  };
}

export class PgPhoneCodeRepository implements PhoneCodeRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async stats(draftId: string, phone: string, now: Date): Promise<PhoneCodeStats> {
    const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const [byPhone, byDraft, last] = await Promise.all([
      this.db
        .selectFrom('phone_verification_codes')
        .select(({ fn }) => [fn.countAll<string>().as('n'), fn.min('created_at').as('oldest')])
        .where('phone_e164', '=', phone)
        .where('created_at', '>', hourAgo)
        .executeTakeFirst(),
      this.db
        .selectFrom('phone_verification_codes')
        .select(({ fn }) => [fn.countAll<string>().as('n'), fn.min('created_at').as('oldest')])
        .where('draft_id', '=', draftId)
        .where('created_at', '>', dayAgo)
        .executeTakeFirst(),
      this.db
        .selectFrom('phone_verification_codes')
        .select('created_at')
        .where('draft_id', '=', draftId)
        .orderBy('created_at', 'desc')
        .limit(1)
        .executeTakeFirst(),
    ]);
    const asDate = (value: unknown) => (value ? new Date(value as string) : null);
    return {
      lastCreatedAt: last?.created_at ?? null,
      sentToPhoneLastHour: Number(byPhone?.n ?? 0),
      oldestToPhoneLastHour: asDate(byPhone?.oldest),
      sentForDraftLastDay: Number(byDraft?.n ?? 0),
      oldestForDraftLastDay: asDate(byDraft?.oldest),
    };
  }

  async replaceActive(record: PhoneCodeRecord, now: Date): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('phone_verification_codes')
        .set({ invalidated_at: now })
        .where('draft_id', '=', record.draftId)
        .where('consumed_at', 'is', null)
        .where('invalidated_at', 'is', null)
        .execute();
      await trx
        .insertInto('phone_verification_codes')
        .values({
          id: record.id,
          draft_id: record.draftId,
          phone_e164: record.phone,
          code_hash: record.codeHash,
          attempts: record.attempts,
          expires_at: record.expiresAt,
          consumed_at: null,
          invalidated_at: null,
          created_at: record.createdAt,
        })
        .execute();
    });
  }

  async verifyAtomically(
    draftId: string,
    decide: (record: PhoneCodeRecord | null) => { outcome: VerifyOutcome; next: PhoneCodeRecord | null },
  ): Promise<VerifyOutcome> {
    return this.db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('phone_verification_codes')
        .selectAll()
        .where('draft_id', '=', draftId)
        .where('consumed_at', 'is', null)
        .where('invalidated_at', 'is', null)
        .orderBy('created_at', 'desc')
        .limit(1)
        .forUpdate()
        .executeTakeFirst();
      const { outcome, next } = decide(row ? toCode(row) : null);
      if (row && next) {
        await trx
          .updateTable('phone_verification_codes')
          .set({ attempts: next.attempts, consumed_at: next.consumedAt, invalidated_at: next.invalidatedAt })
          .where('id', '=', row.id)
          .execute();
      }
      return outcome;
    });
  }
}
