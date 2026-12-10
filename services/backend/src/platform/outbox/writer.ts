import { randomUUID } from 'node:crypto';
import type { Kysely, Transaction } from 'kysely';
import type { PlatformDatabase } from '../db/schema';
import { currentContext } from '../observability/context';
import { assertNoPersonalData } from './pii-guard';
import type { OutboxEventInput } from './types';

/** R5.1: o evento é gravado na mesma transação da mudança que o origina. */
export async function addOutboxEvent(
  trx: Transaction<PlatformDatabase> | Kysely<PlatformDatabase>,
  event: OutboxEventInput,
  now: Date = new Date(),
): Promise<string> {
  assertNoPersonalData(event.payload);
  const id = randomUUID();
  await trx
    .insertInto('outbox_events')
    .values({
      id,
      type: event.type,
      aggregate_id: event.aggregateId,
      payload: JSON.stringify(event.payload),
      status: 'PENDENTE',
      attempts: 0,
      next_attempt_at: now,
      last_error: null,
      correlation_id: event.correlationId ?? currentContext()?.correlationId ?? null,
    })
    .execute();
  return id;
}
