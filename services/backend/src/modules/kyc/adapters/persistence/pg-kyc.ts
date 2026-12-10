import { sql, type Kysely, type Selectable, type Transaction } from 'kysely';
import { PgAccountStatusTx } from '../../../account/adapters/persistence/pg-account';
import type { Database, KycSessionsTable } from '../../../database';
import { ACTIVE_SESSION_STATUSES, type KycProviderName, type KycSession } from '../../domain/session';
import type {
  EventOutcome,
  KycStore,
  KycTx,
  MockReviewCandidate,
  PollCandidateQuery,
  ProcessedEvent,
} from '../../application/ports';

type SessionRow = Selectable<KycSessionsTable>;

function toSession(row: SessionRow): KycSession {
  return {
    id: row.id,
    accountId: row.account_id,
    provider: row.provider,
    providerSessionId: row.provider_session_id,
    status: row.status,
    providerStatus: row.provider_status,
    attempt: row.attempt,
    createdAt: row.created_at,
    sdkFinishedAt: row.sdk_finished_at,
    inReviewAt: row.in_review_at,
    lastPolledAt: row.last_polled_at,
    resolvedAt: row.resolved_at,
    pollStoppedAt: row.poll_stopped_at,
  };
}

function eventValues(event: ProcessedEvent) {
  return {
    event_id: event.eventId,
    session_id: event.sessionId,
    source: event.source,
    provider_status: event.providerStatus,
    outcome: event.outcome,
    received_at: event.receivedAt,
  };
}

/** Transação da decisão e das sessões. Estende a da conta, e a ordem de bloqueio é sempre conta e depois sessão. */
class PgKycTx extends PgAccountStatusTx implements KycTx {
  async lockSession(sessionId: string): Promise<KycSession | null> {
    const row = await this.trx
      .selectFrom('kyc_sessions')
      .selectAll()
      .where('id', '=', sessionId)
      .forUpdate()
      .executeTakeFirst();
    return row ? toSession(row) : null;
  }

  async lockActiveSession(accountId: string): Promise<KycSession | null> {
    const row = await this.trx
      .selectFrom('kyc_sessions')
      .selectAll()
      .where('account_id', '=', accountId)
      .where('status', 'in', [...ACTIVE_SESSION_STATUSES])
      .forUpdate()
      .executeTakeFirst();
    return row ? toSession(row) : null;
  }

  async insertSession(session: KycSession): Promise<void> {
    await this.trx
      .insertInto('kyc_sessions')
      .values({
        id: session.id,
        account_id: session.accountId,
        provider: session.provider,
        provider_session_id: session.providerSessionId,
        status: session.status,
        provider_status: session.providerStatus,
        attempt: session.attempt,
        created_at: session.createdAt,
      })
      .execute();
  }

  async saveSession(session: KycSession): Promise<void> {
    await this.trx
      .updateTable('kyc_sessions')
      .set({
        status: session.status,
        provider_status: session.providerStatus,
        sdk_finished_at: session.sdkFinishedAt,
        in_review_at: session.inReviewAt,
        last_polled_at: session.lastPolledAt,
        resolved_at: session.resolvedAt,
        poll_stopped_at: session.pollStoppedAt,
      })
      .where('id', '=', session.id)
      .execute();
  }

  async supersedeActiveSessions(accountId: string, now: Date): Promise<void> {
    await this.trx
      .updateTable('kyc_sessions')
      .set({ status: 'SUBSTITUIDA', resolved_at: now })
      .where('account_id', '=', accountId)
      .where('status', 'in', [...ACTIVE_SESSION_STATUSES])
      .execute();
  }

  async recordEvent(event: ProcessedEvent): Promise<boolean> {
    const inserted = await this.trx
      .insertInto('kyc_processed_events')
      .values(eventValues(event))
      .onConflict((oc) => oc.column('event_id').doNothing())
      .returning('event_id')
      .executeTakeFirst();
    return inserted !== undefined;
  }

  async setEventOutcome(eventId: string, outcome: EventOutcome, sessionId: string | null): Promise<void> {
    await this.trx
      .updateTable('kyc_processed_events')
      .set({ outcome, session_id: sessionId })
      .where('event_id', '=', eventId)
      .execute();
  }
}

export class PgKycStore implements KycStore {
  constructor(private readonly db: Kysely<Database>) {}

  run<T>(work: (tx: KycTx) => Promise<T>): Promise<T> {
    return this.db.transaction().execute((trx: Transaction<Database>) => work(new PgKycTx(trx)));
  }

  async findSessionByProviderId(
    provider: KycProviderName,
    providerSessionId: string,
  ): Promise<KycSession | null> {
    const row = await this.db
      .selectFrom('kyc_sessions')
      .selectAll()
      .where('provider', '=', provider)
      .where('provider_session_id', '=', providerSessionId)
      .executeTakeFirst();
    return row ? toSession(row) : null;
  }

  async findActiveSession(accountId: string): Promise<KycSession | null> {
    const row = await this.db
      .selectFrom('kyc_sessions')
      .selectAll()
      .where('account_id', '=', accountId)
      .where('status', 'in', [...ACTIVE_SESSION_STATUSES])
      .executeTakeFirst();
    return row ? toSession(row) : null;
  }

  /**
   * R-REC-01 a 03. As travas `SKIP LOCKED` valem só durante esta transação de leitura: a rotina nunca espera uma
   * sessão que o webhook está tratando, e as travas são soltas antes de chamar a Didit. As menos consultadas vêm primeiro.
   */
  async selectPollCandidates(query: PollCandidateQuery): Promise<KycSession[]> {
    const sdkCutoff = new Date(query.now.getTime() - query.minAgeSeconds * 1000);
    const unfinishedCutoff = new Date(query.now.getTime() - query.unfinishedAfterSeconds * 1000);
    return this.db.transaction().execute(async (trx) => {
      const rows = await trx
        .selectFrom('kyc_sessions')
        .selectAll()
        .where('poll_stopped_at', 'is', null)
        .where((eb) =>
          eb.or([
            eb.and([eb('status', '=', 'SDK_CONCLUIDO'), eb('sdk_finished_at', '<=', sdkCutoff)]),
            eb.and([eb('status', '=', 'ABERTA'), eb('created_at', '<=', unfinishedCutoff)]),
            eb.and([
              eb('status', '=', 'EM_ANALISE'),
              sql<boolean>`coalesce(last_polled_at, in_review_at, created_at) <= ${sdkCutoff}`,
            ]),
          ]),
        )
        .orderBy(sql`coalesce(last_polled_at, created_at)`)
        .limit(query.limit)
        .forUpdate()
        .skipLocked()
        .execute();
      return rows.map(toSession);
    });
  }

  async selectMockReviewCandidates(input: {
    now: Date;
    delaySeconds: number;
    limit: number;
  }): Promise<MockReviewCandidate[]> {
    const cutoff = new Date(input.now.getTime() - input.delaySeconds * 1000);
    const result = await sql<{ account_id: string; provider_session_id: string }>`
      SELECT a.id AS account_id, s.provider_session_id
      FROM accounts a
      JOIN kyc_sessions s ON s.account_id = a.id AND s.status = 'EM_ANALISE'
      WHERE a.status = 'EM_ANALISE'
        AND (
          SELECT h.origin FROM account_status_history h
          WHERE h.account_id = a.id AND h.to_status = 'EM_ANALISE'
          ORDER BY h.occurred_at DESC LIMIT 1
        ) = 'mock'
        AND (
          SELECT max(h.occurred_at) FROM account_status_history h
          WHERE h.account_id = a.id AND h.to_status = 'EM_ANALISE'
        ) <= ${cutoff}
      ORDER BY s.in_review_at
      LIMIT ${input.limit}`.execute(this.db);
    return result.rows.map((row) => ({
      accountId: row.account_id,
      providerSessionId: row.provider_session_id,
    }));
  }

  async recordStandaloneEvent(event: ProcessedEvent): Promise<boolean> {
    const inserted = await this.db
      .insertInto('kyc_processed_events')
      .values(eventValues(event))
      .onConflict((oc) => oc.column('event_id').doNothing())
      .returning('event_id')
      .executeTakeFirst();
    return inserted !== undefined;
  }

  async deleteEventsReceivedBefore(before: Date, limit: number): Promise<number> {
    const result = await this.db
      .deleteFrom('kyc_processed_events')
      .where(
        'event_id',
        'in',
        this.db
          .selectFrom('kyc_processed_events')
          .select('event_id')
          .where('received_at', '<', before)
          .limit(limit),
      )
      .executeTakeFirst();
    return Number(result.numDeletedRows);
  }
}
