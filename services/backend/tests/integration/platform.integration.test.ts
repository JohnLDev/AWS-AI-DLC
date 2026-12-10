import { Pool } from 'pg';
import { sql, type Kysely } from 'kysely';
import { OutboxDispatcher } from '../../src/platform/outbox/dispatcher';
import { addOutboxEvent } from '../../src/platform/outbox/writer';
import { runJobOnce } from '../../src/platform/jobs/runner';
import { checkPostgres } from '../../src/platform/db/database';
import { migrateToLatest } from '../../src/platform/db/migrate';
import type { PlatformDatabase } from '../../src/platform/db/schema';
import type { OutboxEventRecord } from '../../src/platform/outbox/types';
import { memoryLogger } from '../helpers';
import { databaseAvailable, setupDatabase, TEST_DATABASE_URL } from './db';

let available = false;
let pool: Pool;
let db: Kysely<PlatformDatabase>;

beforeAll(async () => {
  available = await databaseAvailable();
  if (!available) {
    // eslint-disable-next-line no-console
    console.warn(
      '[integration] PostgreSQL indisponível em TEST_DATABASE_URL; testes de integração pulados. Rode: docker compose up -d',
    );
    return;
  }
  ({ pool, db } = await setupDatabase());
});

afterAll(async () => {
  if (available) await db.destroy();
});

const itDb = (name: string, fn: () => Promise<void>) => it(name, async () => (available ? fn() : undefined));

describe('migrações', () => {
  itDb('são idempotentes: rodar de novo não aplica nada', async () => {
    const { applied } = await migrateToLatest(db as never);
    expect(applied).toEqual([]);
  });

  itDb('a constraint de status do outbox recusa valores inválidos', async () => {
    await expect(
      sql`INSERT INTO outbox_events (id, type, aggregate_id, payload, status) VALUES (gen_random_uuid(), 't', 'a', '{}', 'X')`.execute(
        db,
      ),
    ).rejects.toThrow();
  });
});

describe('outbox', () => {
  beforeEach(async () => {
    if (available) await sql`TRUNCATE outbox_events`.execute(db);
  });

  itDb('o evento só existe se a transação confirmar (R5.1)', async () => {
    await db
      .transaction()
      .execute(async (trx) => {
        await addOutboxEvent(trx, { type: 'T', aggregateId: 'acc-1', payload: { accountId: 'acc-1' } });
        throw new Error('rollback');
      })
      .catch(() => undefined);
    const count = await db
      .selectFrom('outbox_events')
      .select(({ fn }) => fn.countAll<string>().as('n'))
      .executeTakeFirstOrThrow();
    expect(Number(count.n)).toBe(0);
  });

  itDb('recusa payload com dado pessoal', async () => {
    await expect(
      addOutboxEvent(db, { type: 'T', aggregateId: 'a', payload: { cpf: '52998224725' } }),
    ).rejects.toThrow('personal data');
  });

  itDb('2 dispatchers concorrentes entregam cada evento exatamente uma vez (R5.6)', async () => {
    for (let i = 0; i < 30; i += 1) {
      await addOutboxEvent(db, { type: 'T', aggregateId: `acc-${i}`, payload: { accountId: `acc-${i}` } });
    }
    const delivered: string[] = [];
    const consumer = async (event: OutboxEventRecord) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      delivered.push(event.id);
    };
    const { logger } = memoryLogger('worker');
    const a = new OutboxDispatcher({ db, logger, consumers: { T: consumer } });
    const b = new OutboxDispatcher({ db, logger, consumers: { T: consumer } });
    while ((await Promise.all([a.runBatch(), b.runBatch()])).some((n) => n > 0)) {
      // continua até esvaziar
    }
    expect(delivered).toHaveLength(30);
    expect(new Set(delivered).size).toBe(30);
    const rows = await db.selectFrom('outbox_events').select(['status', 'attempts']).execute();
    expect(rows.every((r) => r.status === 'ENTREGUE' && r.attempts === 1)).toBe(true);
  });

  itDb('mantém a ordem por agregado: o segundo evento espera o primeiro (R5.7)', async () => {
    const first = await addOutboxEvent(
      db,
      { type: 'T', aggregateId: 'acc-x', payload: { n: 1 } },
      new Date(),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await addOutboxEvent(db, { type: 'T', aggregateId: 'acc-x', payload: { n: 2 } });
    const order: string[] = [];
    let failFirst = true;
    const { logger } = memoryLogger('worker');
    const dispatcher = new OutboxDispatcher({
      db,
      logger,
      consumers: {
        T: async (event) => {
          if (event.id === first && failFirst) {
            failFirst = false;
            throw Object.assign(new Error('temporary'), { code: 'EXPO_DOWN' });
          }
          order.push(event.id);
        },
      },
    });
    await dispatcher.runBatch();
    // O primeiro falhou e foi reagendado; o segundo não pode ser entregue antes dele.
    expect(order).toEqual([]);
    await db
      .updateTable('outbox_events')
      .set({ next_attempt_at: new Date(Date.now() - 1000) })
      .where('id', '=', first)
      .execute();
    await dispatcher.runBatch();
    expect(order).toEqual([first, second]);
  });

  itDb('evento sem consumidor vai para FALHOU no limite e publica métrica', async () => {
    const id = await addOutboxEvent(db, { type: 'SEM_CONSUMIDOR', aggregateId: 'a', payload: {} });
    await db.updateTable('outbox_events').set({ attempts: 9 }).where('id', '=', id).execute();
    const { logger, text } = memoryLogger('worker');
    await new OutboxDispatcher({ db, logger, consumers: {} }).runBatch();
    const row = await db
      .selectFrom('outbox_events')
      .select(['status', 'last_error'])
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ status: 'FALHOU', last_error: 'NO_CONSUMER' });
    expect(text()).toContain('OutboxEventFailed');
  });

  itDb('publica as métricas de backlog', async () => {
    await addOutboxEvent(db, { type: 'T', aggregateId: 'a', payload: {} });
    const { logger, lines } = memoryLogger('worker');
    await new OutboxDispatcher({ db, logger, consumers: {} }).publishBacklogMetrics();
    expect(lines.find((l) => 'OutboxPending' in l)).toMatchObject({ OutboxPending: 1 });
  });
});

describe('rotinas com trava (R6)', () => {
  itDb('2 runners ao mesmo tempo: um executa e o outro pula', async () => {
    const lockPool = new Pool({ connectionString: TEST_DATABASE_URL, max: 2 });
    const { logger } = memoryLogger('worker');
    let executions = 0;
    const job = {
      name: 'TestJob',
      lockKey: 424242,
      intervalMs: 1_000,
      timeoutMs: 2_000,
      run: async () => {
        executions += 1;
        await new Promise((resolve) => setTimeout(resolve, 200));
      },
    };
    const outcomes = await Promise.all([
      runJobOnce(job, { db, lockPool, logger }),
      runJobOnce(job, { db, lockPool, logger }),
    ]);
    await lockPool.end();
    expect(outcomes.sort()).toEqual(['OK', 'PULADA_SEM_TRAVA']);
    expect(executions).toBe(1);
    const runs = await db
      .selectFrom('job_runs')
      .select('outcome')
      .where('job_name', '=', 'TestJob')
      .execute();
    expect(runs.map((r) => r.outcome).sort()).toEqual(['OK', 'PULADA_SEM_TRAVA']);
  });

  itDb('timeout cancela a rotina, registra FALHOU e libera a trava', async () => {
    const lockPool = new Pool({ connectionString: TEST_DATABASE_URL, max: 1 });
    const { logger } = memoryLogger('worker');
    const slow = {
      name: 'SlowJob',
      lockKey: 434343,
      intervalMs: 1_000,
      timeoutMs: 50,
      run: () => new Promise<void>((r) => setTimeout(r, 500)),
    };
    expect(await runJobOnce(slow, { db, lockPool, logger })).toBe('FALHOU');
    const quick = { ...slow, timeoutMs: 1_000, run: async () => undefined };
    expect(await runJobOnce(quick, { db, lockPool, logger })).toBe('OK');
    await lockPool.end();
  });

  itDb('a trava é liberada quando a conexão cai (R6.3)', async () => {
    const holder = new Pool({ connectionString: TEST_DATABASE_URL, max: 1 });
    const client = await holder.connect();
    await client.query('SELECT pg_advisory_lock($1)', [454545]);
    const lockPool = new Pool({ connectionString: TEST_DATABASE_URL, max: 1 });
    const { logger } = memoryLogger('worker');
    const job = {
      name: 'CrashJob',
      lockKey: 454545,
      intervalMs: 1_000,
      timeoutMs: 1_000,
      run: async () => undefined,
    };
    expect(await runJobOnce(job, { db, lockPool, logger })).toBe('PULADA_SEM_TRAVA');
    client.release(true); // simula a queda da task: a conexão é destruída
    await holder.end();
    expect(await runJobOnce(job, { db, lockPool, logger })).toBe('OK');
    await lockPool.end();
  });
});

describe('saúde profunda', () => {
  itDb('responde true com o banco no ar', async () => {
    expect(await checkPostgres(pool)).toBe(true);
  });

  it('responde false com o banco inacessível', async () => {
    const bad = new Pool({
      connectionString: 'postgres://x:y@127.0.0.1:1/z',
      connectionTimeoutMillis: 200,
      max: 1,
    });
    expect(await checkPostgres(bad, 300)).toBe(false);
    await bad.end();
  });
});
