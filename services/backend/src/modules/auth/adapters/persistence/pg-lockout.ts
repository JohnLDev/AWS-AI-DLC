import { sql, type Kysely, type Selectable } from 'kysely';
import type { Database, LoginLockoutsTable } from '../../../database';
import type { LockoutRepository, ReservationOutcome } from '../../application/ports';
import { DECAY_MS, releaseReservation, reserveAttempt, type LockoutState } from '../../domain/lockout';

const toState = (row: Selectable<LoginLockoutsTable>): LockoutState => ({
  consecutiveFailures: row.consecutive_failures,
  level: row.level,
  lockedUntil: row.locked_until,
  lastFailureAt: row.last_failure_at,
});

/**
 * Bloqueio por CPF no PostgreSQL (LC-U4-02). Toda decisão lê o registro com `FOR UPDATE`, então as tasks veem o mesmo
 * contador. As transações são curtas e nunca incluem a chamada ao provedor de identidade.
 */
export class PgLockoutRepository implements LockoutRepository {
  constructor(private readonly db: Kysely<Database>) {}

  reserve(cpfKey: string, now: Date): Promise<ReservationOutcome> {
    return this.db.transaction().execute(async (trx) => {
      await trx
        .insertInto('login_lockouts')
        .values({ cpf_key: cpfKey })
        .onConflict((oc) => oc.column('cpf_key').doNothing())
        .execute();
      const row = await trx
        .selectFrom('login_lockouts')
        .selectAll()
        .where('cpf_key', '=', cpfKey)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const before = toState(row);
      const result = reserveAttempt(before, now);
      if (result.decision === 'ALLOW') {
        await trx
          .updateTable('login_lockouts')
          .set({
            consecutive_failures: result.state.consecutiveFailures,
            level: result.state.level,
            locked_until: result.state.lockedUntil,
            last_failure_at: result.state.lastFailureAt,
            updated_at: now,
          })
          .where('cpf_key', '=', cpfKey)
          .execute();
      }
      return { result, before };
    });
  }

  async settleSuccess(cpfKey: string): Promise<void> {
    await this.db.deleteFrom('login_lockouts').where('cpf_key', '=', cpfKey).execute();
  }

  release(cpfKey: string, before: LockoutState, reserved: LockoutState): Promise<void> {
    return this.db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('login_lockouts')
        .selectAll()
        .where('cpf_key', '=', cpfKey)
        .forUpdate()
        .executeTakeFirst();
      // Um login correto concorrente já apagou o registro: não há nada a devolver.
      if (!row) return;
      const next = releaseReservation(toState(row), before, reserved);
      await trx
        .updateTable('login_lockouts')
        .set({
          consecutive_failures: next.consecutiveFailures,
          level: next.level,
          locked_until: next.lockedUntil,
          last_failure_at: next.lastFailureAt,
          updated_at: new Date(),
        })
        .where('cpf_key', '=', cpfKey)
        .execute();
    });
  }

  async deleteIdle(now: Date, limit: number): Promise<number> {
    const cutoff = new Date(now.getTime() - DECAY_MS);
    // `GREATEST` ignora NULL: o fim do último bloqueio ou, sem bloqueio, a última falha.
    const result = await this.db
      .deleteFrom('login_lockouts')
      .where(
        'cpf_key',
        'in',
        this.db
          .selectFrom('login_lockouts')
          .select('cpf_key')
          .where(sql<boolean>`coalesce(greatest(last_failure_at, locked_until), created_at) < ${cutoff}`)
          .limit(limit),
      )
      .executeTakeFirst();
    return Number(result.numDeletedRows);
  }
}
