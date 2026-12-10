import type { Kysely, Selectable } from 'kysely';
import type { Database, RefreshTokenFamiliesTable } from '../../../database';
import type { NewTokenRow, TokenFamilyRepository, TokenFamilyRow } from '../../application/ports';

const DAY_MS = 86_400_000;
export const FAMILY_RETENTION_MS = 7 * DAY_MS;
export const REVOKED_RETENTION_MS = DAY_MS;

const toRow = (row: Selectable<RefreshTokenFamiliesTable>): TokenFamilyRow => ({
  tokenHash: row.token_hash,
  familyId: row.family_id,
  accountId: row.account_id,
  familyStartedAt: row.family_started_at,
  issuedAt: row.issued_at,
  replacedAt: row.replaced_at,
  revokedAt: row.revoked_at,
});

const values = (row: NewTokenRow) => ({
  token_hash: row.tokenHash,
  family_id: row.familyId,
  account_id: row.accountId,
  family_started_at: row.familyStartedAt,
  issued_at: row.issuedAt,
});

/** Famílias de refresh tokens no PostgreSQL (LC-U4-05). Só o SHA-256 do token é gravado. */
export class PgTokenFamilyRepository implements TokenFamilyRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async insert(row: NewTokenRow): Promise<void> {
    await this.db.insertInto('refresh_token_families').values(values(row)).execute();
  }

  async find(tokenHash: string): Promise<TokenFamilyRow | null> {
    const row = await this.db
      .selectFrom('refresh_token_families')
      .selectAll()
      .where('token_hash', '=', tokenHash)
      .executeTakeFirst();
    return row ? toRow(row) : null;
  }

  async rotate(oldTokenHash: string, next: NewTokenRow, now: Date): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('refresh_token_families')
        .set({ replaced_at: now })
        .where('token_hash', '=', oldTokenHash)
        .where('replaced_at', 'is', null)
        .execute();
      await trx
        .insertInto('refresh_token_families')
        .values(values(next))
        .onConflict((oc) => oc.column('token_hash').doNothing())
        .execute();
    });
  }

  async revokeFamily(familyId: string, now: Date): Promise<number> {
    const result = await this.db
      .updateTable('refresh_token_families')
      .set({ revoked_at: now })
      .where('family_id', '=', familyId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    return Number(result.numUpdatedRows);
  }

  async deleteStale(now: Date, limit: number): Promise<number> {
    const startedBefore = new Date(now.getTime() - FAMILY_RETENTION_MS);
    const revokedBefore = new Date(now.getTime() - REVOKED_RETENTION_MS);
    const result = await this.db
      .deleteFrom('refresh_token_families')
      .where(
        'token_hash',
        'in',
        this.db
          .selectFrom('refresh_token_families')
          .select('token_hash')
          .where((eb) =>
            eb.or([eb('family_started_at', '<', startedBefore), eb('revoked_at', '<', revokedBefore)]),
          )
          .limit(limit),
      )
      .executeTakeFirst();
    return Number(result.numDeletedRows);
  }
}
