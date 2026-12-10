import { sql, type Kysely } from 'kysely';
import type { Logger } from 'pino';
import type { PlatformDatabase } from '../db/schema';
import { emitMetric } from '../observability/metrics';
import { runWithContext } from '../observability/context';
import { OUTBOX, applyDeliveryOutcome, errorCodeOf, type DeliveryOutcome } from './state';
import type { OutboxConsumer, OutboxEventRecord } from './types';

export interface DispatcherOptions {
  db: Kysely<PlatformDatabase>;
  logger: Logger;
  consumers: Readonly<Record<string, OutboxConsumer>>;
  now?: () => Date;
  random?: () => number;
}

/**
 * Fluxo F3 (U1). Cada evento é processado na própria transação, com a linha travada
 * (`FOR UPDATE SKIP LOCKED`), para que as 2 tasks do worker nunca entreguem o mesmo evento (R5.6).
 * Um evento só é entregue quando não há evento mais antigo e pendente do mesmo agregado (R5.7).
 */
export class OutboxDispatcher {
  private stopped = false;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly options: DispatcherOptions) {}

  /** Processa até um lote. Devolve quantos eventos foram processados. */
  async runBatch(): Promise<number> {
    let processed = 0;
    for (let i = 0; i < OUTBOX.batchSize && !this.stopped; i += 1) {
      const handled = await this.processNext();
      if (!handled) break;
      processed += 1;
    }
    return processed;
  }

  private async processNext(): Promise<boolean> {
    const now = this.options.now?.() ?? new Date();
    return this.options.db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('outbox_events as e')
        .selectAll('e')
        .where('e.status', '=', 'PENDENTE')
        .where('e.next_attempt_at', '<=', now)
        .where(({ not, exists, selectFrom }) =>
          not(
            exists(
              selectFrom('outbox_events as older')
                .select(sql.lit(1).as('one'))
                .whereRef('older.aggregate_id', '=', 'e.aggregate_id')
                .where('older.status', '=', 'PENDENTE')
                .whereRef('older.created_at', '<', 'e.created_at'),
            ),
          ),
        )
        .orderBy('e.created_at')
        .limit(1)
        .forUpdate()
        .skipLocked()
        .executeTakeFirst();
      if (!row) return false;

      const event: OutboxEventRecord = {
        id: row.id,
        type: row.type,
        aggregateId: row.aggregate_id,
        payload: row.payload,
        status: row.status,
        attempts: row.attempts,
        nextAttemptAt: row.next_attempt_at,
        correlationId: row.correlation_id,
      };
      const outcome = await this.deliver(event);
      const next = applyDeliveryOutcome(
        {
          status: row.status,
          attempts: row.attempts,
          nextAttemptAt: row.next_attempt_at,
          deliveredAt: null,
          lastError: row.last_error,
        },
        outcome,
        this.options.now?.() ?? new Date(),
        this.options.random,
      );
      await trx
        .updateTable('outbox_events')
        .set({
          status: next.status,
          attempts: next.attempts,
          next_attempt_at: next.nextAttemptAt,
          delivered_at: next.deliveredAt,
          last_error: next.lastError,
        })
        .where('id', '=', row.id)
        .execute();

      if (next.status === 'FALHOU') {
        this.options.logger.error(
          { eventId: row.id, type: row.type, errorCode: next.lastError },
          'outbox event failed',
        );
        emitMetric(this.options.logger, 'OutboxEventFailed', 1, 'Count', { EventType: row.type });
      } else if (next.status === 'ENTREGUE') {
        emitMetric(this.options.logger, 'OutboxEventDelivered', 1, 'Count', { EventType: row.type });
      }
      return true;
    });
  }

  private async deliver(event: OutboxEventRecord): Promise<DeliveryOutcome> {
    const consumer = this.options.consumers[event.type];
    if (!consumer) return { ok: false, errorCode: 'NO_CONSUMER' };
    try {
      await runWithContext({ correlationId: event.correlationId ?? event.id }, () => consumer(event));
      return { ok: true };
    } catch (error) {
      this.options.logger.warn(
        { eventId: event.id, type: event.type, errorCode: errorCodeOf(error) },
        'outbox delivery failed',
      );
      return { ok: false, errorCode: errorCodeOf(error) };
    }
  }

  /** Métricas do outbox: pendentes e idade do mais antigo (alarme "Outbox atrasado"). */
  async publishBacklogMetrics(): Promise<void> {
    const result = await this.options.db
      .selectFrom('outbox_events')
      .select(({ fn }) => [fn.countAll<string>().as('pending'), fn.min('created_at').as('oldest')])
      .where('status', '=', 'PENDENTE')
      .executeTakeFirst();
    const pending = Number(result?.pending ?? 0);
    const oldest = result?.oldest ? new Date(result.oldest as unknown as string) : null;
    emitMetric(this.options.logger, 'OutboxPending', pending);
    emitMetric(
      this.options.logger,
      'OutboxOldestPendingAgeSeconds',
      oldest ? (Date.now() - oldest.getTime()) / 1000 : 0,
      'Seconds',
    );
  }

  start(): void {
    const loop = async () => {
      if (this.stopped) return;
      let processed = 0;
      try {
        processed = await this.runBatch();
      } catch (error) {
        this.options.logger.error({ err: error }, 'outbox dispatcher iteration failed');
      }
      if (!this.stopped) {
        this.timer = setTimeout(loop, processed === OUTBOX.batchSize ? OUTBOX.busyPollMs : OUTBOX.idlePollMs);
      }
    };
    void loop();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }
}
