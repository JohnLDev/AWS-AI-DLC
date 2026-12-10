import { randomInt, randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import request from 'supertest';
import { cpfFromBase } from '@kyc/shared/testing';
import { loadConfig } from '../../src/platform/config';
import { createHttpApp } from '../../src/platform/http/app';
import { migrateToLatest } from '../../src/platform/db/migrate';
import type { Database } from '../../src/modules/database';
import { composeApi } from '../../src/composition/api';
import { MockIdentityProvider } from '../../src/modules/auth/adapters/external/mock-identity-provider';
import { PgLockoutRepository } from '../../src/modules/auth/adapters/persistence/pg-lockout';
import { PgTokenFamilyRepository } from '../../src/modules/auth/adapters/persistence/pg-token-family';
import { tokenHash } from '../../src/modules/auth/domain/cpf-key';
import { IdentityUnavailableError } from '../../src/modules/auth/domain/identity';
import { cleanAuthTables } from '../../src/modules/auth/jobs/auth-cleanup';
import { systemClock } from '../../src/platform/clock';
import { baseEnv, memoryLogger } from '../helpers';
import { databaseAvailable, setupDatabase, TEST_DATABASE_URL } from './db';

const PASSWORD = 'cavalo azul bateria grampo';
let available = false;
let db: Kysely<Database>;

beforeAll(async () => {
  available = await databaseAvailable();
  if (!available) {
    // eslint-disable-next-line no-console
    console.warn('[integration] PostgreSQL indisponível; testes da U4 pulados. Rode: docker compose up -d');
    return;
  }
  db = (await setupDatabase()).db as unknown as Kysely<Database>;
});
afterAll(async () => {
  if (available) await db.destroy();
});
beforeEach(async () => {
  if (available) await sql`TRUNCATE login_lockouts, refresh_token_families, rate_limit_counters`.execute(db);
});
const itDb = (name: string, fn: () => Promise<void>) => it(name, async () => (available ? fn() : undefined));

const newCpf = () => cpfFromBase(Array.from({ length: 9 }, () => randomInt(0, 10)));

async function insertAccount(status = 'APROVADA', fullName = 'Ana Souza') {
  const id = randomUUID();
  const cpf = newCpf();
  await sql`INSERT INTO accounts (id, cpf, full_name, birth_date, email, monthly_income_cents, cep, street, number,
      district, city, uf, phone_e164, phone_verified_at, status, kyc_retry_count)
    VALUES (${id}, ${cpf}, ${fullName}, '1990-03-15', 'ana@example.com', 500000, '01310100', 'Av. Paulista',
      '1000', 'Bela Vista', 'São Paulo', 'SP', '+5511912345678', now(), ${status}, 0)`.execute(db);
  return { id, cpf };
}

async function build(identity?: MockIdentityProvider, env: Record<string, string> = {}) {
  const logs = memoryLogger();
  const config = await loadConfig({
    ...baseEnv,
    DATABASE_URL: TEST_DATABASE_URL,
    FLAG_PHONE_CODE_SIMULATED: 'true',
    PWNED_CHECK_ENABLED: 'false',
    LOGIN_FAILURE_MIN_MS: '0',
    RATE_LIMIT_LOGIN_PER_IP_MINUTE: '1000',
    RATE_LIMIT_LOGIN_CPF_DISTINCT_PER_IP_HOUR: '1000',
    RATE_LIMIT_REFRESH_PER_IP_MINUTE: '1000',
    RATE_LIMIT_DRAFT_CREATE_PER_IP_HOUR: '1000',
    RATE_LIMIT_CPF_DISTINCT_PER_IP_HOUR: '1000',
    RATE_LIMIT_ACCOUNT_CREATE_PER_IP_HOUR: '1000',
    ...env,
  });
  const idp = identity ?? (await MockIdentityProvider.create());
  const composition = await composeApi({ config, db, logger: logs.logger, identity: idp });
  const app = createHttpApp({
    logger: logs.logger,
    routes: composition.routes,
    authenticators: composition.authenticators,
    middlewares: composition.middlewares,
    rawBodyRoutes: composition.rawBodyRoutes,
  });
  return { app, idp, ...logs };
}
type Api = Awaited<ReturnType<typeof build>>;

async function accountWithLogin(api: Api, status = 'APROVADA', fullName = 'Ana Souza') {
  const account = await insertAccount(status, fullName);
  await api.idp.createUser(account.id, PASSWORD);
  return account;
}
const login = (api: Api, cpf: string, password: string) =>
  request(api.app).post('/v1/auth/sessions').send({ cpf, password });
const familyRows = (accountId: string) =>
  db.selectFrom('refresh_token_families').selectAll().where('account_id', '=', accountId).execute();
const lockoutOf = () => db.selectFrom('login_lockouts').selectAll().execute();

describe('migração 004 (U4)', () => {
  itDb('cria as tabelas e os índices, recusa valores fora dos limites e é idempotente', async () => {
    expect((await migrateToLatest(db as never)).applied).toEqual([]);
    const indexes = await sql<{ indexname: string }>`
      SELECT indexname FROM pg_indexes WHERE tablename IN ('login_lockouts', 'refresh_token_families')`.execute(
      db,
    );
    expect(indexes.rows.map((row) => row.indexname)).toEqual(
      expect.arrayContaining([
        'login_lockouts_pkey',
        'login_lockouts_last_failure_idx',
        'refresh_token_families_pkey',
        'refresh_token_families_family_idx',
        'refresh_token_families_account_idx',
        'refresh_token_families_started_idx',
      ]),
    );
    await expect(
      sql`INSERT INTO login_lockouts (cpf_key, level) VALUES ('a', 10)`.execute(db),
    ).rejects.toThrow();
    await expect(
      sql`INSERT INTO login_lockouts (cpf_key, consecutive_failures) VALUES ('b', 4)`.execute(db),
    ).rejects.toThrow();
  });
});

describe('login, tela inicial, renovação e logout pelo HTTP', () => {
  itDb('o login grava só o hash do refresh token e apaga o estado do bloqueio', async () => {
    const api = await build();
    const account = await accountWithLogin(api);
    await login(api, account.cpf, 'errada').expect(401);
    expect(await lockoutOf()).toHaveLength(1);
    const res = await login(api, account.cpf, PASSWORD).expect(200);
    expect(await lockoutOf()).toHaveLength(0);
    const rows = await familyRows(account.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.token_hash).toBe(tokenHash(res.body.refreshToken));
    expect(JSON.stringify(rows)).not.toContain(res.body.refreshToken);
    expect(api.text()).not.toContain(account.cpf);
    expect(api.text()).not.toContain(PASSWORD);
  });

  itDb('GET /v1/home: aprovada recebe o primeiro nome e as outras recebem 403', async () => {
    const api = await build();
    const approved = await accountWithLogin(api, 'APROVADA', 'Maria Clara Dias');
    const declined = await accountWithLogin(api, 'NEGADA');
    const ok = (await login(api, approved.cpf, PASSWORD).expect(200)).body;
    const no = (await login(api, declined.cpf, PASSWORD).expect(200)).body;
    const home = await request(api.app)
      .get('/v1/home')
      .set('authorization', `Bearer ${ok.accessToken}`)
      .expect(200);
    expect(home.body).toEqual({ firstName: 'Maria' });
    const refused = await request(api.app)
      .get('/v1/home')
      .set('authorization', `Bearer ${no.accessToken}`)
      .expect(403);
    expect(refused.body.code).toBe('ACCOUNT_NOT_APPROVED');
    await request(api.app).get('/v1/home').expect(401);
  });

  itDb(
    'a renovação roda a família no banco, o reuso a revoga e o logout revoga só o token da conta',
    async () => {
      const api = await build();
      const account = await accountWithLogin(api);
      const first = (await login(api, account.cpf, PASSWORD).expect(200)).body;
      const second = (
        await request(api.app)
          .post('/v1/auth/sessions/refresh')
          .send({ refreshToken: first.refreshToken })
          .expect(200)
      ).body;
      const rows = await familyRows(account.id);
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((row) => row.family_id)).size).toBe(1);
      expect(
        rows.find((row) => row.token_hash === tokenHash(first.refreshToken))?.replaced_at,
      ).not.toBeNull();
      // O token antigo, fora da tolerância, é reuso: família revogada no banco.
      await sql`UPDATE refresh_token_families SET replaced_at = now() - interval '1 minute' WHERE token_hash = ${tokenHash(first.refreshToken)}`.execute(
        db,
      );
      await request(api.app)
        .post('/v1/auth/sessions/refresh')
        .send({ refreshToken: first.refreshToken })
        .expect(401);
      expect((await familyRows(account.id)).every((row) => row.revoked_at !== null)).toBe(true);
      await request(api.app)
        .post('/v1/auth/sessions/refresh')
        .send({ refreshToken: second.refreshToken })
        .expect(401);

      const other = (await login(api, account.cpf, PASSWORD).expect(200)).body;
      await request(api.app)
        .delete('/v1/auth/sessions/current')
        .set('authorization', `Bearer ${other.accessToken}`)
        .send({ refreshToken: other.refreshToken })
        .expect(204);
      await request(api.app)
        .post('/v1/auth/sessions/refresh')
        .send({ refreshToken: other.refreshToken })
        .expect(401);
    },
  );

  itDb('a conta criada pelo cadastro (U2) já nasce com a família do refresh token', async () => {
    const api = await build();
    const cpf = newCpf();
    const started = await request(api.app).post('/v1/registration-drafts').expect(201);
    const token = started.body.draftToken as string;
    const call = (method: 'put' | 'post', path: string, body: object) =>
      request(api.app)[method](path).set('x-registration-token', token).send(body);
    await call('put', '/v1/registration-drafts/current/personal-data', {
      fullName: 'Ana Souza',
      cpf,
      birthDate: '1990-03-15',
      email: 'ana@example.com',
      monthlyIncomeCents: 500000,
    }).expect(200);
    await call('put', '/v1/registration-drafts/current/address', {
      cep: '01310100',
      street: 'Av. Paulista',
      number: '1000',
      district: 'Bela Vista',
      city: 'São Paulo',
      uf: 'SP',
    }).expect(200);
    await call('post', '/v1/registration-drafts/current/phone-codes', {
      phone: `+5511${randomInt(900000000, 999999999)}`,
    }).expect(202);
    await call('post', '/v1/registration-drafts/current/phone-verifications', { code: '000000' }).expect(200);
    const docs = await request(api.app).get('/v1/consent-documents/current').expect(200);
    await call('put', '/v1/registration-drafts/current/consents', {
      acceptances: (docs.body as { documentType: string; version: string }[]).map((d) => ({
        documentType: d.documentType,
        documentVersion: d.version,
      })),
    }).expect(200);
    const created = await call('post', '/v1/accounts', { password: PASSWORD }).expect(201);
    const rows = await familyRows(created.body.accountId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.token_hash).toBe(tokenHash(created.body.tokens.refreshToken));
  });
});

describe('bloqueio no PostgreSQL com duas tasks', () => {
  itDb(
    '10 tentativas paralelas por duas instâncias da API fazem no máximo 3 chamadas ao provedor',
    async () => {
      const identity = await MockIdentityProvider.create();
      const taskA = await build(identity);
      const taskB = await build(identity);
      const account = await accountWithLogin(taskA);
      const authenticate = jest.spyOn(identity, 'authenticate');
      const results = await Promise.all(
        Array.from({ length: 10 }, (_unused, index) =>
          login(index % 2 ? taskA : taskB, account.cpf, 'errada'),
        ),
      );
      expect(results.filter((res) => res.status === 401)).toHaveLength(3);
      expect(results.filter((res) => res.status === 429)).toHaveLength(7);
      expect(authenticate).toHaveBeenCalledTimes(3);
      const [row] = await lockoutOf();
      expect(row).toMatchObject({ level: 1, consecutive_failures: 0 });
      const locked = results.find((res) => res.status === 429)!;
      expect(locked.body).toMatchObject({ code: 'LOGIN_LOCKED' });
      expect(new Date(locked.body.retryAt).getTime()).toBeGreaterThan(Date.now());
    },
  );

  itDb('provedor indisponível devolve a reserva no banco e não bloqueia', async () => {
    const identity = await MockIdentityProvider.create();
    const api = await build(identity);
    const account = await accountWithLogin(api);
    jest.spyOn(identity, 'authenticate').mockRejectedValue(new IdentityUnavailableError());
    for (let i = 0; i < 4; i += 1) await login(api, account.cpf, 'x').expect(503);
    const rows = await lockoutOf();
    expect(rows.every((row) => row.level === 0 && row.consecutive_failures === 0)).toBe(true);
  });

  itDb('CPF sem conta bloqueia igual e o registro não guarda o CPF', async () => {
    const api = await build();
    const cpf = newCpf();
    for (let i = 0; i < 3; i += 1) await login(api, cpf, 'x').expect(401);
    const locked = await login(api, cpf, 'x').expect(429);
    expect(locked.body.code).toBe('LOGIN_LOCKED');
    const rows = await lockoutOf();
    expect(JSON.stringify(rows)).not.toContain(cpf);
    expect(rows[0]?.cpf_key).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('limpeza (AuthCleanupJob) no banco', () => {
  itDb(
    'apaga bloqueios ociosos há mais de 24 h do fim do bloqueio e famílias antigas, e mantém o resto',
    async () => {
      const api = await build();
      const account = await accountWithLogin(api);
      await login(api, account.cpf, PASSWORD).expect(200);
      for (let i = 0; i < 3; i += 1) await login(api, account.cpf, 'errada').expect(401);
      const lockouts = new PgLockoutRepository(db);
      const families = new PgTokenFamilyRepository(db);
      await sql`INSERT INTO login_lockouts (cpf_key, level, last_failure_at, locked_until) VALUES ('velho', 2, now() - interval '3 days', now() - interval '2 days')`.execute(
        db,
      );
      await sql`INSERT INTO login_lockouts (cpf_key, level, last_failure_at, locked_until) VALUES ('recente', 2, now() - interval '30 hours', now() - interval '2 hours')`.execute(
        db,
      );
      await sql`INSERT INTO refresh_token_families (token_hash, family_id, account_id, family_started_at, issued_at) VALUES ('antigo', gen_random_uuid(), ${account.id}, now() - interval '8 days', now() - interval '8 days')`.execute(
        db,
      );
      const result = await cleanAuthTables({ lockouts, families, clock: systemClock });
      expect(result).toEqual({ lockouts: 1, families: 1 });
      const keys = (await lockoutOf()).map((row) => row.cpf_key);
      expect(keys).toContain('recente');
      expect(keys).not.toContain('velho');
      expect((await familyRows(account.id)).some((row) => row.token_hash === 'antigo')).toBe(false);
      expect(await familyRows(account.id)).toHaveLength(1);
    },
  );
});
