import { randomInt, randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import request from 'supertest';
import { cpfFromBase } from '@kyc/shared/testing';
import { loadConfig } from '../../src/platform/config';
import { createHttpApp } from '../../src/platform/http/app';
import { migrateToLatest } from '../../src/platform/db/migrate';
import { OutboxDispatcher } from '../../src/platform/outbox/dispatcher';
import type { Authenticator } from '../../src/platform/http/routes';
import type { Database } from '../../src/modules/database';
import { composeApi } from '../../src/composition/api';
import { composeKyc } from '../../src/composition/kyc';
import { MockIdentityProvider } from '../../src/modules/auth/adapters/external/mock-identity-provider';
import { PgKycStore } from '../../src/modules/kyc/adapters/persistence/pg-kyc';
import { deleteOldKycEvents } from '../../src/modules/kyc/jobs/kyc-event-cleanup';
import { reconcileKycSessions } from '../../src/modules/kyc/jobs/kyc-reconciliation';
import { ACCOUNT_STATUS_CHANGED } from '../../src/modules/notification/application/notification-service';
import { systemClock } from '../../src/platform/clock';
import { signWebhook, WEBHOOK_SECRET } from '../support/u3-memory';
import { baseEnv, memoryLogger } from '../helpers';
import { databaseAvailable, setupDatabase, TEST_DATABASE_URL } from './db';

let available = false;
let db: Kysely<Database>;

beforeAll(async () => {
  available = await databaseAvailable();
  if (!available) {
    // eslint-disable-next-line no-console
    console.warn('[integration] PostgreSQL indisponível; testes da U3 pulados. Rode: docker compose up -d');
    return;
  }
  db = (await setupDatabase()).db as unknown as Kysely<Database>;
});
afterAll(async () => {
  if (available) await db.destroy();
});
beforeEach(async () => {
  if (available) {
    await sql`TRUNCATE kyc_sessions, kyc_processed_events, push_tokens, rate_limit_counters, outbox_events`.execute(
      db,
    );
  }
});
const itDb = (name: string, fn: () => Promise<void>) => it(name, async () => (available ? fn() : undefined));

const newCpf = () => cpfFromBase(Array.from({ length: 9 }, () => randomInt(0, 10)));

async function insertAccount(
  status: 'AGUARDANDO_VALIDACAO' | 'EM_ANALISE' | 'APROVADA' | 'NEGADA' = 'AGUARDANDO_VALIDACAO',
  retryCount = 0,
) {
  const id = randomUUID();
  await sql`INSERT INTO accounts (id, cpf, full_name, birth_date, email, monthly_income_cents, cep, street, number,
      district, city, uf, phone_e164, phone_verified_at, status, kyc_retry_count)
    VALUES (${id}, ${newCpf()}, 'Ana Souza', '1990-03-15', 'ana@example.com', 500000, '01310100', 'Av. Paulista',
      '1000', 'Bela Vista', 'São Paulo', 'SP', '+5511912345678', now(), ${status}, ${retryCount})`.execute(
    db,
  );
  return id;
}

async function insertHistory(accountId: string, from: string | null, to: string, origin: string, at: Date) {
  await sql`INSERT INTO account_status_history (id, account_id, from_status, to_status, origin, occurred_at)
    VALUES (${randomUUID()}, ${accountId}, ${from}, ${to}, ${origin}, ${at})`.execute(db);
}

/** Servidor da Didit simulado por `fetch`: cria sessões e devolve o status definido pelo teste. */
function fakeDidit() {
  const statuses = new Map<string, string>();
  let counter = 0;
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    if (init?.method === 'POST' && path === '/v3/session/') {
      counter += 1;
      const id = `didit-${randomUUID()}-${counter}`;
      return new Response(JSON.stringify({ session_id: id, session_token: `tok-${counter}` }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    }
    const match = /^\/v3\/session\/(.+)\/decision\/$/.exec(path);
    if (match) {
      const id = decodeURIComponent(match[1] as string);
      return new Response(JSON.stringify({ status: statuses.get(id) ?? 'In Progress' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, statuses };
}

async function build(env: Record<string, string> = {}) {
  const logs = memoryLogger();
  const config = await loadConfig({
    ...baseEnv,
    DATABASE_URL: TEST_DATABASE_URL,
    ADAPTER_KYC: 'real',
    DIDIT_API_KEY: 'test-api-key-value-0000',
    DIDIT_WORKFLOW_ID: 'workflow-test',
    DIDIT_WEBHOOK_SECRET: WEBHOOK_SECRET,
    FLAG_PHONE_CODE_SIMULATED: 'true',
    PWNED_CHECK_ENABLED: 'false',
    ...env,
  });
  const didit = fakeDidit();
  const identity = await MockIdentityProvider.create();
  const composition = await composeApi({
    config,
    db,
    logger: logs.logger,
    identity,
    fetchImpl: didit.fetchImpl,
  });
  const jwt: Authenticator = (req, res, next) => {
    const id = req.header('x-test-account');
    if (!id) {
      res.status(401).json({ code: 'UNAUTHORIZED' });
      return;
    }
    res.locals.accountId = id;
    next();
  };
  const app = createHttpApp({
    logger: logs.logger,
    routes: composition.routes,
    authenticators: { ...composition.authenticators, jwt },
    middlewares: composition.middlewares,
    rawBodyRoutes: composition.rawBodyRoutes,
  });
  const u3 = composeKyc({ config, db, logger: logs.logger, fetchImpl: didit.fetchImpl });
  return { app, config, didit, u3, ...logs };
}
type Api = Awaited<ReturnType<typeof build>>;

const as = (accountId: string) => ({ 'x-test-account': accountId });

async function startSession(api: Api, accountId: string) {
  await request(api.app).post('/v1/kyc/sessions').set(as(accountId)).send({}).expect(201);
  const row = await db
    .selectFrom('kyc_sessions')
    .selectAll()
    .where('account_id', '=', accountId)
    .where('status', 'in', ['ABERTA', 'SDK_CONCLUIDO', 'EM_ANALISE'])
    .executeTakeFirstOrThrow();
  return row;
}

let eventCounter = 0;
function webhook(api: Api, sessionId: string, accountId: string, status: string, eventId?: string) {
  eventCounter += 1;
  const signed = signWebhook(
    {
      webhook_type: 'status.updated',
      event_id: eventId ?? `it-${randomUUID()}-${eventCounter}`,
      session_id: sessionId,
      status,
      vendor_data: accountId,
    },
    new Date(),
  );
  return request(api.app).post('/v1/webhooks/didit').set(signed.headers).send(signed.raw);
}

const statusOf = async (accountId: string) =>
  (await db.selectFrom('accounts').select('status').where('id', '=', accountId).executeTakeFirstOrThrow())
    .status;
const historyOf = (accountId: string) =>
  db
    .selectFrom('account_status_history')
    .selectAll()
    .where('account_id', '=', accountId)
    .orderBy('occurred_at')
    .execute();
const outboxOf = (accountId: string) =>
  db.selectFrom('outbox_events').selectAll().where('aggregate_id', '=', accountId).execute();

describe('migração 003 (U3)', () => {
  itDb('cria as tabelas e o índice único de sessão ativa, e é idempotente', async () => {
    expect((await migrateToLatest(db as never)).applied).toEqual([]);
    const tables = await sql<{ table_name: string }>`
      SELECT table_name FROM information_schema.tables
      WHERE table_name IN ('kyc_sessions', 'kyc_processed_events', 'push_tokens') ORDER BY table_name`.execute(
      db,
    );
    expect(tables.rows.map((r) => r.table_name)).toEqual([
      'kyc_processed_events',
      'kyc_sessions',
      'push_tokens',
    ]);
    const indexes = await sql<{
      indexname: string;
    }>`SELECT indexname FROM pg_indexes WHERE tablename = 'kyc_sessions'`.execute(db);
    expect(indexes.rows.map((r) => r.indexname)).toEqual(
      expect.arrayContaining(['kyc_sessions_one_active_idx']),
    );
  });

  itDb('o banco recusa duas sessões ativas da mesma conta e status inválidos', async () => {
    const accountId = await insertAccount();
    const insert = (providerId: string, status: string) =>
      sql`INSERT INTO kyc_sessions (id, account_id, provider, provider_session_id, status)
        VALUES (${randomUUID()}, ${accountId}, 'didit', ${providerId}, ${status})`.execute(db);
    await insert('a', 'ABERTA');
    await expect(insert('b', 'SDK_CONCLUIDO')).rejects.toThrow(/kyc_sessions_one_active_idx/);
    await insert('c', 'SUBSTITUIDA');
    await expect(insert('d', 'QUALQUER')).rejects.toThrow();
    await expect(insert('a', 'RESOLVIDA')).rejects.toThrow(/kyc_sessions_provider_session_key/);
  });
});

describe('webhook completo pelo HTTP com assinatura (KYC-03)', () => {
  it.each([
    ['Approved', 'APROVADA'],
    ['Declined', 'NEGADA'],
    ['In Review', 'EM_ANALISE'],
  ])('%s leva a conta para %s, com histórico, evento e outbox', async (status, expected) => {
    if (!available) return;
    const api = await build();
    const accountId = await insertAccount();
    const session = await startSession(api, accountId);
    await request(api.app)
      .post('/v1/kyc/sessions/current/sdk-completions')
      .set(as(accountId))
      .send({})
      .expect(204);
    const response = await webhook(api, session.provider_session_id, accountId, status);
    expect(response.status).toBe(200);
    expect(await statusOf(accountId)).toBe(expected);
    const history = await historyOf(accountId);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      from_status: 'AGUARDANDO_VALIDACAO',
      to_status: expected,
      origin: 'webhook',
    });
    const outbox = await outboxOf(accountId);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.type).toBe('AccountStatusChanged');
    expect(outbox[0]?.payload).toEqual({ accountId, from: 'AGUARDANDO_VALIDACAO', to: expected });
    const me = await request(api.app).get('/v1/accounts/me').set(as(accountId)).expect(200);
    expect(me.body.status).toBe(expected);
  });

  itDb('o mesmo evento duas vezes e a assinatura inválida', async () => {
    const api = await build();
    const accountId = await insertAccount();
    const session = await startSession(api, accountId);
    await webhook(api, session.provider_session_id, accountId, 'Approved', 'same-event').then((r) =>
      expect(r.status).toBe(200),
    );
    await webhook(api, session.provider_session_id, accountId, 'Approved', 'same-event').then((r) =>
      expect(r.status).toBe(200),
    );
    expect(await historyOf(accountId)).toHaveLength(1);
    const forged = signWebhook(
      { webhook_type: 'status.updated', event_id: 'x', session_id: 's', status: 'Approved' },
      new Date(),
      'x'.repeat(40),
    );
    await request(api.app).post('/v1/webhooks/didit').set(forged.headers).send(forged.raw).expect(401);
  });

  itDb('webhook de sessão desconhecida e de outra conta não mudam nada', async () => {
    const api = await build();
    const accountId = await insertAccount();
    const other = await insertAccount();
    const session = await startSession(api, accountId);
    await webhook(api, 'nao-existe', accountId, 'Approved').then((r) => expect(r.status).toBe(200));
    await webhook(api, session.provider_session_id, other, 'Approved').then((r) =>
      expect(r.status).toBe(200),
    );
    expect(await statusOf(accountId)).toBe('AGUARDANDO_VALIDACAO');
    expect(await statusOf(other)).toBe('AGUARDANDO_VALIDACAO');
    const outcomes = await db.selectFrom('kyc_processed_events').select('outcome').execute();
    expect(outcomes.map((o) => o.outcome).sort()).toEqual(['SESSION_UNKNOWN', 'VENDOR_MISMATCH']);
  });

  itDb('corpo acima de 100 KB passa só na rota do webhook', async () => {
    const api = await build();
    const accountId = await insertAccount();
    const big = JSON.stringify({ filler: 'x'.repeat(150_000) });
    await request(api.app)
      .post('/v1/kyc/sessions')
      .set(as(accountId))
      .set('content-type', 'application/json')
      .send(big)
      .expect(413);
    const res = await request(api.app)
      .post('/v1/webhooks/didit')
      .set('content-type', 'application/json')
      .send(big);
    expect(res.status).toBe(401);
  });
});

describe('concorrência no banco', () => {
  itDb('dez inícios de sessão simultâneos deixam uma única sessão ativa', async () => {
    const api = await build({ RATE_LIMIT_KYC_SESSION_PER_ACCOUNT_HOUR: '100' });
    const accountId = await insertAccount();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => request(api.app).post('/v1/kyc/sessions').set(as(accountId)).send({})),
    );
    expect(results.map((r) => r.status)).toEqual(Array(10).fill(201));
    const active = await db
      .selectFrom('kyc_sessions')
      .select('id')
      .where('account_id', '=', accountId)
      .where('status', 'in', ['ABERTA', 'SDK_CONCLUIDO', 'EM_ANALISE'])
      .execute();
    expect(active).toHaveLength(1);
  });

  itDb('webhook e consulta periódica ao mesmo tempo geram uma única transição', async () => {
    const api = await build({ KYC_POLL_MIN_AGE_SECONDS: '1' });
    const accountId = await insertAccount();
    const session = await startSession(api, accountId);
    await request(api.app)
      .post('/v1/kyc/sessions/current/sdk-completions')
      .set(as(accountId))
      .send({})
      .expect(204);
    api.didit.statuses.set(session.provider_session_id, 'Approved');
    await sql`UPDATE kyc_sessions SET sdk_finished_at = now() - interval '1 minute' WHERE id = ${session.id}`.execute(
      db,
    );
    const deps = {
      store: api.u3.store,
      provider: api.u3.provider,
      decisions: api.u3.decisions,
      clock: systemClock,
      logger: api.logger,
      metrics: api.u3.metrics,
      config: { minAgeSeconds: 1, unfinishedAfterSeconds: 900, giveUpHours: 24, reviewLimitHours: 168 },
    };
    const [hook] = await Promise.all([
      webhook(api, session.provider_session_id, accountId, 'Approved'),
      reconcileKycSessions(deps),
    ]);
    expect(hook.status).toBe(200);
    expect(await statusOf(accountId)).toBe('APROVADA');
    expect(await historyOf(accountId)).toHaveLength(1);
    expect(await outboxOf(accountId)).toHaveLength(1);
  });

  itDb('duas novas tentativas simultâneas gastam uma só', async () => {
    const api = await build();
    const accountId = await insertAccount('NEGADA');
    await insertHistory(
      accountId,
      'AGUARDANDO_VALIDACAO',
      'NEGADA',
      'webhook',
      new Date('2026-01-01T00:00:00Z'),
    );
    const results = await Promise.all([
      request(api.app).post('/v1/accounts/me/kyc-retries').set(as(accountId)).send({}),
      request(api.app).post('/v1/accounts/me/kyc-retries').set(as(accountId)).send({}),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const row = await db
      .selectFrom('accounts')
      .select(['status', 'kyc_retry_count'])
      .where('id', '=', accountId)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ status: 'AGUARDANDO_VALIDACAO', kyc_retry_count: 1 });
    expect((await historyOf(accountId)).map((h) => h.origin)).toEqual(['webhook', 'nova_tentativa']);
  });

  itDb('a consulta pula a sessão que outra transação está tratando (SKIP LOCKED)', async () => {
    const api = await build();
    const accountId = await insertAccount();
    const session = await startSession(api, accountId);
    await sql`UPDATE kyc_sessions SET status = 'SDK_CONCLUIDO', sdk_finished_at = now() - interval '1 hour' WHERE id = ${session.id}`.execute(
      db,
    );
    const query = { now: new Date(), minAgeSeconds: 60, unfinishedAfterSeconds: 900, limit: 10 };
    expect((await api.u3.store.selectPollCandidates(query)).map((s) => s.id)).toEqual([session.id]);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const holder = api.u3.store.run(async (tx) => {
      await tx.lockSession(session.id);
      await held;
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await api.u3.store.selectPollCandidates(query)).toEqual([]);
    release();
    await holder;
  });
});

describe('prazo e limite da nova tentativa no banco (KYC-08)', () => {
  itDb('antes do prazo recusa, e no instante exato aceita', async () => {
    const api = await build({ KYC_RETRY_WAIT_SECONDS: '3600' });
    const accountId = await insertAccount('NEGADA');
    await insertHistory(
      accountId,
      'AGUARDANDO_VALIDACAO',
      'NEGADA',
      'webhook',
      new Date(Date.now() - 3_000_000),
    );
    const early = await request(api.app)
      .post('/v1/accounts/me/kyc-retries')
      .set(as(accountId))
      .send({})
      .expect(422);
    expect(early.body.code).toBe('RETRY_TOO_EARLY');
    await sql`UPDATE accounts SET status = 'NEGADA' WHERE id = ${accountId}`.execute(db);
    const other = await insertAccount('NEGADA', 3);
    await insertHistory(other, 'AGUARDANDO_VALIDACAO', 'NEGADA', 'webhook', new Date('2020-01-01T00:00:00Z'));
    const limit = await request(api.app)
      .post('/v1/accounts/me/kyc-retries')
      .set(as(other))
      .send({})
      .expect(422);
    expect(limit.body.code).toBe('RETRY_LIMIT_REACHED');
    const me = await request(api.app).get('/v1/accounts/me').set(as(other)).expect(200);
    expect(me.body.nextStep).toBe('DECLINED_FINAL');
  });

  itDb('o histórico continua imutável com a U3', async () => {
    const accountId = await insertAccount();
    await insertHistory(accountId, null, 'AGUARDANDO_VALIDACAO', 'cadastro', new Date());
    await expect(
      sql`DELETE FROM account_status_history WHERE account_id = ${accountId}`.execute(db),
    ).rejects.toThrow(/append-only/);
  });
});

describe('limite de leitura da conta no PostgreSQL', () => {
  itDb('a quarta leitura do minuto recebe 429', async () => {
    const api = await build({ RATE_LIMIT_ACCOUNT_READ_PER_ACCOUNT_MINUTE: '3' });
    const accountId = await insertAccount();
    for (let i = 0; i < 3; i += 1)
      await request(api.app).get('/v1/accounts/me').set(as(accountId)).expect(200);
    await request(api.app).get('/v1/accounts/me').set(as(accountId)).expect(429);
  });
});

describe('token de push e consumidor com o outbox (NOT-01 e 02)', () => {
  const TOKEN = 'ExponentPushToken[integrationtoken0001]';

  itDb('o token passa de uma conta para a que registrou por último', async () => {
    const api = await build();
    const first = await insertAccount();
    const second = await insertAccount();
    const put = (id: string) =>
      request(api.app).put('/v1/push-tokens/current').set(as(id)).send({ token: TOKEN, platform: 'ios' });
    await put(first).expect(204);
    await put(second).expect(204);
    const rows = await db.selectFrom('push_tokens').select(['account_id', 'token']).execute();
    expect(rows).toEqual([{ account_id: second, token: TOKEN }]);
    await request(api.app).delete('/v1/push-tokens/current').set(as(second)).expect(204);
    expect(await db.selectFrom('push_tokens').select('account_id').execute()).toEqual([]);
  });

  itDb('a saída da análise vira um push pelo outbox, e outras mudanças não', async () => {
    const api = await build();
    const accountId = await insertAccount();
    await request(api.app)
      .put('/v1/push-tokens/current')
      .set(as(accountId))
      .send({ token: TOKEN, platform: 'ios' })
      .expect(204);
    const session = await startSession(api, accountId);
    await webhook(api, session.provider_session_id, accountId, 'In Review').then((r) =>
      expect(r.status).toBe(200),
    );
    await webhook(api, session.provider_session_id, accountId, 'Approved').then((r) =>
      expect(r.status).toBe(200),
    );
    expect(await statusOf(accountId)).toBe('APROVADA');
    const dispatcher = new OutboxDispatcher({
      db,
      logger: api.logger,
      consumers: { [ACCOUNT_STATUS_CHANGED]: api.u3.notifications.consumer() },
    });
    while ((await dispatcher.runBatch()) > 0) {
      // esvazia o outbox
    }
    const pushes = api.lines.filter((l) => String(l.msg ?? l.message ?? '').includes('would be sent'));
    expect(pushes).toHaveLength(1);
    expect(api.text()).not.toContain(TOKEN);
    const rows = await outboxOf(accountId);
    expect(rows.every((r) => r.status === 'ENTREGUE')).toBe(true);
  });
});

describe('seleção das contas do mock e limpeza de eventos', () => {
  itDb('a revisão do mock só aparece depois do atraso e só se a entrada em análise foi do mock', async () => {
    const api = await build();
    const mockAccount = await insertAccount('EM_ANALISE');
    const webhookAccount = await insertAccount('EM_ANALISE');
    for (const [id, origin] of [
      [mockAccount, 'mock'],
      [webhookAccount, 'webhook'],
    ] as const) {
      await insertHistory(id, 'AGUARDANDO_VALIDACAO', 'EM_ANALISE', origin, new Date(Date.now() - 120_000));
      await sql`INSERT INTO kyc_sessions (id, account_id, provider, provider_session_id, status, in_review_at)
        VALUES (${randomUUID()}, ${id}, 'mock', ${`mock-${id}`}, 'EM_ANALISE', now())`.execute(db);
    }
    const found = await api.u3.store.selectMockReviewCandidates({
      now: new Date(),
      delaySeconds: 60,
      limit: 10,
    });
    expect(found.map((c) => c.accountId)).toEqual([mockAccount]);
    expect(
      await api.u3.store.selectMockReviewCandidates({
        now: new Date(Date.now() - 600_000),
        delaySeconds: 60,
        limit: 10,
      }),
    ).toEqual([]);
  });

  itDb('apaga só os eventos com mais de 90 dias', async () => {
    const store = new PgKycStore(db);
    const insert = (id: string, daysAgo: number) =>
      sql`INSERT INTO kyc_processed_events (event_id, source, provider_status, outcome, received_at)
        VALUES (${id}, 'webhook', 'Approved', 'NO_CHANGE', now() - ${daysAgo} * interval '1 day')`.execute(
        db,
      );
    await insert('old-1', 120);
    await insert('old-2', 91);
    await insert('new-1', 89);
    expect(await deleteOldKycEvents(store, systemClock)).toBe(2);
    expect(
      (await db.selectFrom('kyc_processed_events').select('event_id').execute()).map((e) => e.event_id),
    ).toEqual(['new-1']);
  });
});
