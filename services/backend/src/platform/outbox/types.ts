import type { OutboxStatus } from '../db/schema';

export interface OutboxEventInput {
  type: string;
  /** Agrupa eventos que precisam ser entregues em ordem, por exemplo o ID da conta (R5.7). */
  aggregateId: string;
  payload: Record<string, unknown>;
  correlationId?: string;
}

export interface OutboxEventRecord {
  id: string;
  type: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  status: OutboxStatus;
  attempts: number;
  nextAttemptAt: Date;
  correlationId: string | null;
}

/** Consumidor de um tipo de evento. Precisa ser idempotente pelo `id` do evento (R5.5). */
export type OutboxConsumer = (event: OutboxEventRecord) => Promise<void>;
