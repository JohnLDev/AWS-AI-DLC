import { sql, type Kysely } from 'kysely';
import type { RateLimitStore } from './limiter';

interface RateLimitDb {
  rate_limit_counters: { bucket: string; subject_hash: string; window_start: Date; count: number };
}

/** Incremento atômico: `INSERT ... ON CONFLICT DO UPDATE ... RETURNING count` (NFR Design U2, seção 2). */
export class PgRateLimitStore implements RateLimitStore {
  constructor(private readonly db: Kysely<RateLimitDb>) {}

  async increment(bucket: string, subjectHash: string, windowStart: Date): Promise<number> {
    const row = await this.db
      .insertInto('rate_limit_counters')
      .values({ bucket, subject_hash: subjectHash, window_start: windowStart, count: 1 })
      .onConflict((oc) =>
        oc
          .columns(['bucket', 'subject_hash', 'window_start'])
          .doUpdateSet({ count: sql`rate_limit_counters.count + 1` }),
      )
      .returning('count')
      .executeTakeFirstOrThrow();
    return row.count;
  }

  async markSeen(bucket: string, subjectHash: string, windowStart: Date): Promise<boolean> {
    const row = await this.db
      .insertInto('rate_limit_counters')
      .values({ bucket, subject_hash: subjectHash, window_start: windowStart, count: 1 })
      .onConflict((oc) => oc.columns(['bucket', 'subject_hash', 'window_start']).doNothing())
      .returning('count')
      .executeTakeFirst();
    return row !== undefined;
  }

  async forget(bucket: string, subjectHash: string, windowStart: Date): Promise<void> {
    await this.db
      .deleteFrom('rate_limit_counters')
      .where('bucket', '=', bucket)
      .where('subject_hash', '=', subjectHash)
      .where('window_start', '=', windowStart)
      .execute();
  }

  async deleteWindowsBefore(before: Date): Promise<number> {
    const result = await this.db
      .deleteFrom('rate_limit_counters')
      .where('window_start', '<', before)
      .executeTakeFirst();
    return Number(result.numDeletedRows);
  }
}

/** Armazenamento em memória para testes e para o ambiente local sem banco. */
export class MemoryRateLimitStore implements RateLimitStore {
  readonly counters = new Map<string, number>();

  private key(bucket: string, subjectHash: string, windowStart: Date) {
    return `${bucket}|${subjectHash}|${windowStart.getTime()}`;
  }

  async increment(bucket: string, subjectHash: string, windowStart: Date): Promise<number> {
    const key = this.key(bucket, subjectHash, windowStart);
    const next = (this.counters.get(key) ?? 0) + 1;
    this.counters.set(key, next);
    return next;
  }

  async markSeen(bucket: string, subjectHash: string, windowStart: Date): Promise<boolean> {
    const key = this.key(bucket, subjectHash, windowStart);
    if (this.counters.has(key)) return false;
    this.counters.set(key, 1);
    return true;
  }

  async forget(bucket: string, subjectHash: string, windowStart: Date): Promise<void> {
    this.counters.delete(this.key(bucket, subjectHash, windowStart));
  }

  async deleteWindowsBefore(before: Date): Promise<number> {
    let deleted = 0;
    for (const key of [...this.counters.keys()]) {
      if (Number(key.split('|')[2]) < before.getTime()) {
        this.counters.delete(key);
        deleted += 1;
      }
    }
    return deleted;
  }
}
