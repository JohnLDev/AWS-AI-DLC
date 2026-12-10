/** Relógio monotônico e espera injetáveis, para os testes não esperarem de verdade. */
export interface Timer {
  /** Milissegundos desde um ponto qualquer, sem voltar nunca. */
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const monotonicTimer: Timer = {
  now: () => Number(process.hrtime.bigint() / 1_000_000n),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/**
 * Piso de tempo (U4-NFR-SEG-03): espera até `minMs` terem passado desde `startedAt`. Se já passou, não espera.
 * A espera é um `await` e não ocupa CPU.
 */
export async function waitUntilElapsed(
  startedAt: number,
  minMs: number,
  timer: Timer = monotonicTimer,
): Promise<void> {
  const remaining = minMs - (timer.now() - startedAt);
  if (remaining > 0) await timer.sleep(remaining);
}
