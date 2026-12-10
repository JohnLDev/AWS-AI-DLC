import type { ColumnType, Generated } from 'kysely';

export type OutboxStatus = 'PENDENTE' | 'ENTREGUE' | 'FALHOU';
export type JobOutcome = 'OK' | 'FALHOU' | 'PULADA_SEM_TRAVA';

export interface OutboxEventsTable {
  id: string;
  type: string;
  aggregate_id: string;
  payload: ColumnType<Record<string, unknown>, string, string>;
  status: OutboxStatus;
  attempts: number;
  next_attempt_at: ColumnType<Date, Date | string, Date | string>;
  last_error: string | null;
  correlation_id: string | null;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  delivered_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
}

export interface JobRunsTable {
  id: Generated<string>;
  job_name: string;
  started_at: ColumnType<Date, Date | string, never>;
  finished_at: ColumnType<Date, Date | string, never>;
  outcome: JobOutcome;
  error_code: string | null;
}

/** Tabelas da plataforma. Os módulos de domínio (U2 a U4) estendem esta interface. */
export interface PlatformDatabase {
  outbox_events: OutboxEventsTable;
  job_runs: JobRunsTable;
}
