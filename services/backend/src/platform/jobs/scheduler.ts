import type { JobDefinition, JobRunOutcome } from './types';

export type JobExecutor = (job: JobDefinition) => Promise<JobRunOutcome>;

/** Agendador do worker: cada rotina roda no seu intervalo, sem sobrepor execuções na mesma task. */
export class JobScheduler {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private stopped = false;

  constructor(
    private readonly jobs: readonly JobDefinition[],
    private readonly execute: JobExecutor,
  ) {
    const names = new Set<string>();
    const keys = new Set<number>();
    for (const job of jobs) {
      if (names.has(job.name) || keys.has(job.lockKey))
        throw new Error(`duplicate job name or lock key: ${job.name}`);
      names.add(job.name);
      keys.add(job.lockKey);
    }
  }

  start(): void {
    for (const job of this.jobs) this.schedule(job, 0);
  }

  private schedule(job: JobDefinition, delayMs: number): void {
    if (this.stopped) return;
    const timer = setTimeout(async () => {
      try {
        await this.execute(job);
      } finally {
        this.schedule(job, job.intervalMs);
      }
    }, delayMs);
    this.timers.set(job.name, timer);
  }

  stop(): void {
    this.stopped = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
}
