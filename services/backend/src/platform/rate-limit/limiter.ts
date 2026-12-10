import { createHmac } from 'node:crypto';
import type { Logger } from 'pino';
import { Errors } from '../http/problem';
import { emitMetric } from '../observability/metrics';

export interface RateLimitRule {
  /** Nome do limite, usado como dimensão da métrica (ex.: `draft-create:ip`). */
  name: string;
  limit: number;
  windowMs: number;
}

/** Armazenamento atômico dos contadores (tabela `rate_limit_counters` ou memória nos testes). */
export interface RateLimitStore {
  /** Incrementa e devolve o novo valor. */
  increment(bucket: string, subjectHash: string, windowStart: Date): Promise<number>;
  /** Registra o par na janela. Devolve true se for novo. */
  markSeen(bucket: string, subjectHash: string, windowStart: Date): Promise<boolean>;
  /** Remove a marca do par, para que um item recusado não passe na repetição. */
  forget(bucket: string, subjectHash: string, windowStart: Date): Promise<void>;
  deleteWindowsBefore(before: Date): Promise<number>;
}

export function windowStartOf(now: Date, windowMs: number): Date {
  return new Date(Math.floor(now.getTime() / windowMs) * windowMs);
}

/** Valores do assunto nunca são guardados em texto: só o HMAC com o pepper (E7, U2). */
export function subjectHash(pepper: string, bucket: string, value: string): string {
  return createHmac('sha256', pepper).update(`${bucket}:${value}`).digest('hex');
}

export class RateLimiter {
  constructor(
    private readonly store: RateLimitStore,
    private readonly pepper: string,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Conta uma chamada. Acima do limite, lança `429 RATE_LIMITED` com `retryAt`. */
  async consume(rule: RateLimitRule, value: string): Promise<void> {
    const start = windowStartOf(this.now(), rule.windowMs);
    const count = await this.store.increment(rule.name, subjectHash(this.pepper, rule.name, value), start);
    if (count > rule.limit) this.reject(rule, start);
  }

  /**
   * Conta itens diferentes por grupo (ex.: CPFs diferentes por IP, R-RL-02). Repetir um item aceito
   * na mesma janela não gasta o limite. Um item recusado perde a marca e continua recusado na repetição;
   * sem isso, cada CPF novo passaria na segunda tentativa.
   */
  async consumeDistinct(rule: RateLimitRule, group: string, item: string): Promise<void> {
    const start = windowStartOf(this.now(), rule.windowMs);
    const seenBucket = `${rule.name}:seen`;
    const seenHash = subjectHash(this.pepper, seenBucket, `${group}|${item}`);
    const isNew = await this.store.markSeen(seenBucket, seenHash, start);
    if (!isNew) return;
    const count = await this.store.increment(rule.name, subjectHash(this.pepper, rule.name, group), start);
    if (count > rule.limit) {
      await this.store.forget(seenBucket, seenHash, start);
      this.reject(rule, start);
    }
  }

  private reject(rule: RateLimitRule, start: Date): never {
    emitMetric(this.logger, 'RateLimited', 1, 'Count', { Limit: rule.name });
    throw Errors.rateLimited(new Date(start.getTime() + rule.windowMs).toISOString());
  }
}

export const MINUTE_MS = 60 * 1000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;
