import type { Kysely } from 'kysely';
import type { Database } from '../../../database';
import type { PushTokenRecord, PushTokenRepository } from '../../application/ports';

export class PgPushTokenRepository implements PushTokenRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async upsertMovingToken(record: PushTokenRecord, now: Date): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      // Um token pertence a uma conta só: aparelho compartilhado passa o token para quem registrou por último.
      await trx
        .deleteFrom('push_tokens')
        .where('token', '=', record.token)
        .where('account_id', '!=', record.accountId)
        .execute();
      await trx
        .insertInto('push_tokens')
        .values({
          account_id: record.accountId,
          token: record.token,
          platform: record.platform,
          created_at: now,
          updated_at: now,
        })
        .onConflict((oc) =>
          oc
            .column('account_id')
            .doUpdateSet({ token: record.token, platform: record.platform, updated_at: now }),
        )
        .execute();
    });
  }

  async findByAccount(accountId: string): Promise<PushTokenRecord | null> {
    const row = await this.db
      .selectFrom('push_tokens')
      .select(['account_id', 'token', 'platform'])
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    return row ? { accountId: row.account_id, token: row.token, platform: row.platform } : null;
  }

  async deleteByAccount(accountId: string): Promise<void> {
    await this.db.deleteFrom('push_tokens').where('account_id', '=', accountId).execute();
  }
}
