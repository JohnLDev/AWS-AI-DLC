import { randomInt, randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import request from 'supertest';
import { cpfFromBase } from '@kyc/shared/testing';
import { loadConfig } from '../../src/platform/config';
import { createHttpApp } from '../../src/platform/http/app';
import { ApiError } from '../../src/platform/http/problem';
import { HOUR_MS, RateLimiter } from '../../src/platform/rate-limit/limiter';
import { PgRateLimitStore } from '../../src/platform/rate-limit/repository';
import { migrateToLatest } from '../../src/platform/db/migrate';
import type { Database } from '../../src/modules/database';
import { composeApi } from '../../src/composition/api';
import { DRAFT_TOKEN_HEADER } from '../../src/modules/auth/adapters/http/authenticators';
import { MockIdentityProvider } from '../../src/modules/auth/adapters/external/mock-identity-provider';
import { reconcileIdentities } from '../../src/modules/auth/jobs/identity-reconcile';
import {
  PgAccountRepository,
  PgIdentityIntentRepository,
} from '../../src/modules/account/adapters/persistence/pg-account';
import { PgDraftRepository } from '../../src/modules/registration/adapters/persistence/pg-registration';
import { deleteExpiredDrafts } from '../../src/modules/registration/jobs/draft-cleanup';
import { hashDraftToken, newDraft } from '../../src/modules/registration/domain/draft';
import { verifyRecord, type StoredConsentRecord } from '../../src/modules/consent/domain/record';
import { baseEnv, memoryLogger } from '../helpers';
import { databaseAvailable, setupDatabase, TEST_DATABASE_URL } from './db';

const PASSWORD = 'cavalo azul bateria grampo';
const ADDRESS = {
  cep: '01310100',
  street: 'Av. Paulista',
  number: '1000',
  district: 'Bela Vista',
  city: 'São Paulo',
  uf: 'SP',
};

/** Contas e aceites são só de inserção: cada teste usa um CPF novo, e nada dessas tabelas é apagado. */
function newCpf(): string {
  return cpfFromBase(Array.from({ length: 9 }, () => randomInt(0, 10)));
}

let available = false;
let db: Kysely<Database>;

beforeAll(async () => {
  available = await databaseAvailable();
  if (!available) {
    // eslint-disable-next-line no-console
    console.warn(
      '[integration] PostgreSQL indisponível em TEST_DATABASE_URL; testes da U2 pulados. Rode: docker compose up -d',
    );
    return;
  }
  db = (await setupDatabase()).db as unknown as Kysely<Database>;
});

afterAll(async () => {
  if (available) await db.destroy();
});

beforeEach(async () => {
  if (available)
    await sql`TRUNCATE registration_drafts, rate_limit_counters, identity_intents CASCADE`.execute(db);
});

const itDb = (name: string, fn: () => Promise<void>) => it(name, async () => (available ? fn() : undefined));

async function buildApi(env: Record<string, string> = {}) {
  const { logger, text } = memoryLogger();
  const config = await loadConfig({
    ...baseEnv,
    DATABASE_URL: TEST_DATABASE_URL,
    FLAG_PHONE_CODE_SIMULATED: 'true',
    PWNED_CHECK_ENABLED: 'false',
    RATE_LIMIT_DRAFT_CREATE_PER_IP_HOUR: '1000',
    RATE_LIMIT_CPF_DISTINCT_PER_IP_HOUR: '1000',
    RATE_LIMIT_ACCOUNT_CREATE_PER_IP_HOUR: '1000',
    ...env,
  });
  const identity = await MockIdentityProvider.create();
  const composition = await composeApi({ config, db, logger, identity });
  const app = createHttpApp({
    logger,
    routes: [
      ...composition.routes,
      {
        method: 'get',
        path: '/test/me',
        access: { kind: 'authenticated', authenticator: 'jwt' },
        handler: (_req, res) => {
          res.json({ accountId: res.locals.accountId });
        },
      },
    ],
    authenticators: composition.authenticators,
    middlewares: composition.middlewares,
  });
  return { app, identity, text };
}

type Api = Awaited<ReturnType<typeof buildApi>>;

async function draftUntilPassword(api: Api, cpf: string): Promise<string> {
  const started = await request(api.app).post('/v1/registration-drafts').expect(201);
  const token = started.body.draftToken as string;
  const put = (path: string, body: object) =>
    request(api.app).put(path).set(DRAFT_TOKEN_HEADER, token).send(body);
  const post = (path: string, body: object) =>
    request(api.app).post(path).set(DRAFT_TOKEN_HEADER, token).send(body);
  await put('/v1/registration-drafts/current/personal-data', {
    fullName: 'Ana Souza',
    cpf,
    birthDate: '1990-03-15',
    email: 'ana@example.com',
    monthlyIncomeCents: 500000,
  }).expect(200);
  await put('/v1/registration-drafts/current/address', ADDRESS).expect(200);
  await post('/v1/registration-drafts/current/phone-codes', { phone: '+5511912345678' }).expect(202);
  await post('/v1/registration-drafts/current/phone-verifications', { code: '000000' }).expect(200);
  const docs = await request(api.app).get('/v1/consent-documents/current').expect(200);
  const acceptances = (docs.body as { documentType: string; version: string }[]).map((d) => ({
    documentType: d.documentType,
    documentVersion: d.version,
  }));
  const consents = await put('/v1/registration-drafts/current/consents', { acceptances }).expect(200);
  expect(consents.body.step).toBe('PASSWORD');
  return token;
}

describe('migração da U2', () => {
  itDb('é idempotente e publica os documentos de exemplo com o hash do conteúdo', async () => {
    expect((await migrateToLatest(db as never)).applied).toEqual([]);
    const docs = await sql<{ document_type: string; ok: boolean }>`
      SELECT d.document_type, d.content_hash = encode(sha256(convert_to(d.content, 'UTF8')), 'hex') AS ok
      FROM consent_document_current c JOIN consent_documents d USING (document_type, version)
      ORDER BY d.document_type`.execute(db);
    expect(docs.rows).toEqual([
      { document_type: 'PRIVACY_POLICY', ok: true },
      { document_type: 'TERMS_OF_USE', ok: true },
    ]);
  });
});

describe('gatilhos de imutabilidade (R-CON-06)', () => {
  // Gatilhos de linha só disparam com linhas: garante uma conta com aceites e histórico.
  async function ensureAccount() {
    const api = await buildApi();
    const token = await draftUntilPassword(api, newCpf());
    await request(api.app)
      .post('/v1/accounts')
      .set(DRAFT_TOKEN_HEADER, token)
      .send({ password: PASSWORD })
      .expect(201);
  }

  for (const table of ['consent_documents', 'consent_records', 'account_status_history']) {
    itDb(`${table}: UPDATE, DELETE e TRUNCATE são recusados`, async () => {
      await ensureAccount();
      await expect(
        sql`UPDATE ${sql.table(table)} SET ${sql.ref(table === 'consent_documents' ? 'title' : 'id')} = ${sql.ref(table === 'consent_documents' ? 'title' : 'id')}`.execute(
          db,
        ),
      ).rejects.toThrow(/append-only/);
      await expect(sql`DELETE FROM ${sql.table(table)}`.execute(db)).rejects.toThrow(/append-only/);
      await expect(sql`TRUNCATE ${sql.table(table)} CASCADE`.execute(db)).rejects.toThrow(/append-only/);
    });
  }

  itDb('a versão vigente pode mudar, porque fica fora da tabela de documentos', async () => {
    const result = await sql`UPDATE consent_document_current SET version = version`.execute(db);
    expect(Number(result.numAffectedRows)).toBe(2);
  });
});

describe('fluxo HTTP completo com PostgreSQL', () => {
  itDb(
    'do rascunho à conta com tokens aceitos pelo autenticador jwt; o banco guarda a prova e limpa o rascunho',
    async () => {
      const api = await buildApi();
      const cpf = newCpf();
      const token = await draftUntilPassword(api, cpf);

      const created = await request(api.app)
        .post('/v1/accounts')
        .set(DRAFT_TOKEN_HEADER, token)
        .send({ password: PASSWORD })
        .expect(201);
      expect(created.body).toMatchObject({ status: 'AGUARDANDO_VALIDACAO', nextStep: 'START_KYC' });
      const { accountId } = created.body as { accountId: string };

      const me = await request(api.app)
        .get('/test/me')
        .set('authorization', `Bearer ${created.body.tokens.accessToken}`)
        .expect(200);
      expect(me.body.accountId).toBe(accountId);

      const account = await db
        .selectFrom('accounts')
        .selectAll()
        .where('id', '=', accountId)
        .executeTakeFirstOrThrow();
      expect(account).toMatchObject({
        cpf,
        status: 'AGUARDANDO_VALIDACAO',
        birth_date: '1990-03-15',
        phone_e164: '+5511912345678',
      });

      const history = await db
        .selectFrom('account_status_history')
        .selectAll()
        .where('account_id', '=', accountId)
        .execute();
      expect(history).toEqual([
        expect.objectContaining({ from_status: null, to_status: 'AGUARDANDO_VALIDACAO', origin: 'cadastro' }),
      ]);

      const records = await db
        .selectFrom('consent_records as r')
        .innerJoin('consent_documents as d', (j) =>
          j.onRef('d.document_type', '=', 'r.document_type').onRef('d.version', '=', 'r.document_version'),
        )
        .select([
          'r.id',
          'r.account_id',
          'r.document_type',
          'r.document_version',
          'r.document_hash',
          'r.accepted_at',
          'r.record_hash',
          'r.record_hash_version',
          'd.content',
        ])
        .where('r.account_id', '=', accountId)
        .execute();
      expect(records).toHaveLength(2);
      for (const r of records) {
        const stored: StoredConsentRecord = {
          id: r.id,
          accountId: r.account_id,
          documentType: r.document_type as StoredConsentRecord['documentType'],
          documentVersion: r.document_version,
          documentHash: r.document_hash,
          acceptedAt: new Date(r.accepted_at).toISOString(),
          recordHash: r.record_hash,
          recordHashVersion: r.record_hash_version,
        };
        expect(verifyRecord(stored, r.content)).toEqual({
          documentHashMatches: true,
          recordHashMatches: true,
        });
      }

      const draft = await db
        .selectFrom('registration_drafts')
        .selectAll()
        .where('token_hash', '=', hashDraftToken(token))
        .executeTakeFirstOrThrow();
      expect(draft).toMatchObject({
        account_id: accountId,
        cpf: null,
        full_name: null,
        email: null,
        phone_e164: null,
        consents: [],
      });
      expect(draft.completed_at).not.toBeNull();
      const codes = await db
        .selectFrom('phone_verification_codes')
        .select('id')
        .where('draft_id', '=', draft.id)
        .execute();
      expect(codes).toEqual([]);
      expect(await db.selectFrom('identity_intents').select('account_id').execute()).toEqual([]);

      // Repetição segura (R-ACC-06) e nada sensível no log.
      const again = await request(api.app)
        .post('/v1/accounts')
        .set(DRAFT_TOKEN_HEADER, token)
        .send({ password: PASSWORD })
        .expect(201);
      expect(again.body.accountId).toBe(accountId);
      expect(api.text()).not.toContain(cpf);
      expect(api.text()).not.toContain(PASSWORD);
    },
  );
});

describe('CPF concorrente (R-ACC-04)', () => {
  itDb(
    'duas contas com o mesmo CPF ao mesmo tempo: uma 201, outra 409, sem usuário sobrando no provedor',
    async () => {
      const api = await buildApi();
      const cpf = newCpf();
      const [a, b] = await Promise.all([draftUntilPassword(api, cpf), draftUntilPassword(api, cpf)]);
      const results = await Promise.all(
        [a, b].map((token) =>
          request(api.app).post('/v1/accounts').set(DRAFT_TOKEN_HEADER, token).send({ password: PASSWORD }),
        ),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([201, 409]);
      const loser = results.find((r) => r.status === 409)!;
      expect(loser.body.code).toBe('CPF_ALREADY_REGISTERED');
      const winner = results.find((r) => r.status === 201)!;
      const accounts = await db.selectFrom('accounts').select('id').where('cpf', '=', cpf).execute();
      expect(accounts).toEqual([{ id: winner.body.accountId }]);
      expect(api.identity.hasUser(winner.body.accountId)).toBe(true);
      expect(await db.selectFrom('identity_intents').select('account_id').execute()).toEqual([]);
    },
  );
});

describe('conciliação de intenções (NFR Design U2, seção 3)', () => {
  itDb('apaga do provedor o usuário sem conta, mantém o que tem conta, e conta as falhas', async () => {
    const identity = await MockIdentityProvider.create();
    const intents = new PgIdentityIntentRepository(db);
    const accounts = new PgAccountRepository(db);
    const { logger, text } = memoryLogger('worker');
    const old = new Date(Date.now() - 20 * 60 * 1000);

    const orphan = randomUUID();
    await identity.createUser(orphan, PASSWORD);
    await intents.create(orphan, old);

    const api = await buildApi();
    const token = await draftUntilPassword(api, newCpf());
    const created = await request(api.app)
      .post('/v1/accounts')
      .set(DRAFT_TOKEN_HEADER, token)
      .send({ password: PASSWORD })
      .expect(201);
    await intents.create(created.body.accountId, old);

    const fresh = randomUUID();
    await intents.create(fresh, new Date());

    const result = await reconcileIdentities({
      intents,
      accounts,
      identity,
      clock: { now: () => new Date() },
      logger,
    });
    expect(result).toEqual({ deleted: 1, kept: 1, failed: 0 });
    expect(identity.hasUser(orphan)).toBe(false);
    const left = await db.selectFrom('identity_intents').select('account_id').execute();
    expect(left).toEqual([{ account_id: fresh }]);

    // Provedor fora do ar: a intenção fica, a falha é contada e o alarme sai na 3ª.
    const failing = randomUUID();
    await intents.create(failing, old);
    const broken = {
      ...identity,
      deleteUser: async () => Promise.reject(new Error('down')),
    } as unknown as MockIdentityProvider;
    for (let i = 0; i < 3; i += 1)
      await reconcileIdentities({
        intents,
        accounts,
        identity: broken,
        clock: { now: () => new Date() },
        logger,
      });
    const row = await db
      .selectFrom('identity_intents')
      .select('failed_attempts')
      .where('account_id', '=', failing)
      .executeTakeFirstOrThrow();
    expect(row.failed_attempts).toBe(3);
    expect(text()).toContain('IDENTITY_ORPHANED');
  });
});

describe('limites de taxa no PostgreSQL (NFR Design U2, seção 2)', () => {
  itDb('incremento atômico: 20 chamadas simultâneas com limite 5 aceitam exatamente 5', async () => {
    const limiter = new RateLimiter(
      new PgRateLimitStore(db),
      baseEnv.RATE_LIMIT_PEPPER,
      memoryLogger().logger,
    );
    const rule = { name: 'it:concurrent', limit: 5, windowMs: HOUR_MS };
    const outcomes = await Promise.all(
      Array.from({ length: 20 }, () =>
        limiter.consume(rule, '203.0.113.9').then(
          () => true,
          (error: unknown) => {
            if (error instanceof ApiError && error.status === 429) return false;
            throw error;
          },
        ),
      ),
    );
    expect(outcomes.filter(Boolean)).toHaveLength(5);
  });

  itDb('CPFs distintos: o recusado continua recusado na repetição; o aceito não gasta o limite', async () => {
    const limiter = new RateLimiter(
      new PgRateLimitStore(db),
      baseEnv.RATE_LIMIT_PEPPER,
      memoryLogger().logger,
    );
    const rule = { name: 'it:distinct', limit: 1, windowMs: HOUR_MS };
    await limiter.consumeDistinct(rule, 'ip', 'cpf-a');
    await limiter.consumeDistinct(rule, 'ip', 'cpf-a');
    await expect(limiter.consumeDistinct(rule, 'ip', 'cpf-b')).rejects.toMatchObject({ status: 429 });
    await expect(limiter.consumeDistinct(rule, 'ip', 'cpf-b')).rejects.toMatchObject({ status: 429 });
    const stored = await db.selectFrom('rate_limit_counters').select(['subject_hash']).execute();
    expect(JSON.stringify(stored)).not.toMatch(/cpf-|ip/);
  });

  itDb('pela API: o 3º rascunho do mesmo IP na hora recebe 429 com retryAt (R-RL-01)', async () => {
    const api = await buildApi({ RATE_LIMIT_DRAFT_CREATE_PER_IP_HOUR: '2' });
    await request(api.app).post('/v1/registration-drafts').expect(201);
    await request(api.app).post('/v1/registration-drafts').expect(201);
    const res = await request(api.app).post('/v1/registration-drafts').expect(429);
    expect(res.body).toMatchObject({ code: 'RATE_LIMITED', retryAt: expect.any(String) });
  });
});

describe('limpeza de rascunhos (R-DRF-04)', () => {
  itDb('apaga os vencidos e os concluídos há mais de 24 h, e mantém os demais', async () => {
    const drafts = new PgDraftRepository(db);
    const now = new Date();
    const hoursAgo = (h: number) => new Date(now.getTime() - h * HOUR_MS);
    const ids = {
      active: randomUUID(),
      expired: randomUUID(),
      oldDone: randomUUID(),
      recentDone: randomUUID(),
    };
    await drafts.create(newDraft(ids.active, `h-${ids.active}`, now, 168));
    await drafts.create(newDraft(ids.expired, `h-${ids.expired}`, hoursAgo(200), 168));
    await drafts.create(newDraft(ids.oldDone, `h-${ids.oldDone}`, hoursAgo(30), 168));
    await drafts.create(newDraft(ids.recentDone, `h-${ids.recentDone}`, hoursAgo(2), 168));
    await db
      .updateTable('registration_drafts')
      .set({ completed_at: hoursAgo(25) })
      .where('id', '=', ids.oldDone)
      .execute();
    await db
      .updateTable('registration_drafts')
      .set({ completed_at: hoursAgo(1) })
      .where('id', '=', ids.recentDone)
      .execute();

    expect(await deleteExpiredDrafts(drafts, { now: () => now })).toBe(2);
    const left = (await db.selectFrom('registration_drafts').select('id').execute()).map((r) => r.id).sort();
    expect(left).toEqual([ids.active, ids.recentDone].sort());
  });
});
