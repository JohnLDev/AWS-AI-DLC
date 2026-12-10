export interface JobDefinition {
  name: string;
  /** Chave numérica única por rotina para o advisory lock do PostgreSQL. */
  lockKey: number;
  intervalMs: number;
  /** Duração máxima. Ao vencer, a rotina é cancelada e a trava é liberada (NFR Design 1.3). */
  timeoutMs: number;
  run: (signal: AbortSignal) => Promise<void>;
}

export type JobRunOutcome = 'OK' | 'FALHOU' | 'PULADA_SEM_TRAVA';
