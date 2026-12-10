import request from 'supertest';
import { createHttpApp } from '../../src/platform/http/app';
import { clientIpMiddleware } from '../../src/platform/http/client-ip';
import type { RouteDefinition } from '../../src/platform/http/routes';
import { registrationRoutes } from '../../src/modules/registration/adapters/http/routes';
import {
  DRAFT_TOKEN_HEADER,
  draftAuthenticator,
  jwtAuthenticator,
} from '../../src/modules/auth/adapters/http/authenticators';
import { ADDRESS, ANA, GOOD_PASSWORD, buildU2 } from '../support/memory';

const TOKEN = DRAFT_TOKEN_HEADER;

/** App HTTP da U2 com os repositórios em memória: cobre contratos, validação e códigos de erro das rotas. */
async function buildApi(options: Parameters<typeof buildU2>[0] = {}) {
  const u2 = await buildU2(options);
  const whoAmI: RouteDefinition = {
    method: 'get',
    path: '/test/me',
    access: { kind: 'authenticated', authenticator: 'jwt' },
    handler: (_req, res) => {
      res.json({ accountId: res.locals.accountId });
    },
  };
  const app = createHttpApp({
    logger: u2.logger,
    routes: [
      ...registrationRoutes({
        registration: u2.registration,
        consents: u2.consents,
        accountCreation: u2.accountCreation,
        passwordPolicy: u2.passwordPolicy,
        limiter: u2.limiter,
        passwordCheckPerDraftHour: 3,
      }),
      whoAmI,
    ],
    authenticators: {
      draft: draftAuthenticator(u2.registration),
      draftForAccount: draftAuthenticator(u2.registration, { allowCompleted: true }),
      jwt: jwtAuthenticator(u2.identity),
    },
    middlewares: [clientIpMiddleware('socket')],
  });
  return { ...u2, app };
}

type Api = Awaited<ReturnType<typeof buildApi>>;

async function startDraft(api: Api): Promise<string> {
  const res = await request(api.app).post('/v1/registration-drafts').expect(201);
  return res.body.draftToken as string;
}

async function fillDraft(api: Api, token: string) {
  await request(api.app)
    .put('/v1/registration-drafts/current/personal-data')
    .set(TOKEN, token)
    .send(ANA)
    .expect(200);
  await request(api.app)
    .put('/v1/registration-drafts/current/address')
    .set(TOKEN, token)
    .send(ADDRESS)
    .expect(200);
  await request(api.app)
    .post('/v1/registration-drafts/current/phone-codes')
    .set(TOKEN, token)
    .send({ phone: '+5511912345678' })
    .expect(202);
  await request(api.app)
    .post('/v1/registration-drafts/current/phone-verifications')
    .set(TOKEN, token)
    .send({ code: '000000' })
    .expect(200);
  const docs = await request(api.app).get('/v1/consent-documents/current').expect(200);
  const acceptances = (docs.body as { documentType: string; version: string }[]).map((d) => ({
    documentType: d.documentType,
    documentVersion: d.version,
  }));
  return request(api.app)
    .put('/v1/registration-drafts/current/consents')
    .set(TOKEN, token)
    .send({ acceptances })
    .expect(200);
}

describe('rotas da U2: fluxo completo', () => {
  it('rascunho até a conta criada, com JWT aceito pelo autenticador jwt (CAD-01..05, CRED-01..04)', async () => {
    const api = await buildApi();
    const token = await startDraft(api);

    const current = await request(api.app)
      .get('/v1/registration-drafts/current')
      .set(TOKEN, token)
      .expect(200);
    expect(current.body).toMatchObject({ step: 'PERSONAL_DATA', personalData: null });

    const consents = await fillDraft(api, token);
    expect(consents.body).toMatchObject({ step: 'PASSWORD', missingSteps: [] });

    await request(api.app)
      .post('/v1/password-checks')
      .set(TOKEN, token)
      .send({ password: GOOD_PASSWORD })
      .expect(200, { ok: true });

    const created = await request(api.app)
      .post('/v1/accounts')
      .set(TOKEN, token)
      .send({ password: GOOD_PASSWORD })
      .expect(201);
    expect(created.body).toMatchObject({ status: 'AGUARDANDO_VALIDACAO', nextStep: 'START_KYC' });
    expect(created.body.tokens.accessToken).toEqual(expect.any(String));

    const me = await request(api.app)
      .get('/test/me')
      .set('authorization', `Bearer ${created.body.tokens.accessToken}`)
      .expect(200);
    expect(me.body.accountId).toBe(created.body.accountId);

    // R-ACC-06: repetir com o mesmo rascunho devolve a mesma conta; o rascunho concluído não serve para mais nada.
    const again = await request(api.app)
      .post('/v1/accounts')
      .set(TOKEN, token)
      .send({ password: GOOD_PASSWORD })
      .expect(201);
    expect(again.body.accountId).toBe(created.body.accountId);
    const gone = await request(api.app).get('/v1/registration-drafts/current').set(TOKEN, token).expect(404);
    expect(gone.body.code).toBe('DRAFT_NOT_FOUND');

    // Nada de CPF, senha ou token no log.
    const log = api.text();
    expect(log).not.toContain(ANA.cpf);
    expect(log).not.toContain(GOOD_PASSWORD);
    expect(log).not.toContain(token);
  });
});

describe('rotas da U2: erros e validação', () => {
  it('sem token, ou com token desconhecido, devolve DRAFT_NOT_FOUND (R-DRF-02)', async () => {
    const api = await buildApi();
    for (const req of [
      request(api.app).get('/v1/registration-drafts/current'),
      request(api.app).get('/v1/registration-drafts/current').set(TOKEN, 'x'.repeat(43)),
      request(api.app).post('/v1/accounts').send({ password: GOOD_PASSWORD }),
    ]) {
      const res = await req;
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('DRAFT_NOT_FOUND');
    }
  });

  it('dados pessoais inválidos devolvem VALIDATION_FAILED sem ecoar os valores (CAD-01)', async () => {
    const api = await buildApi();
    const token = await startDraft(api);
    const res = await request(api.app)
      .put('/v1/registration-drafts/current/personal-data')
      .set(TOKEN, token)
      .send({ ...ANA, cpf: '11111111111', email: 'nao-e-email' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.fields.map((f: { field: string }) => f.field).sort()).toEqual(['cpf', 'email']);
    expect(JSON.stringify(res.body)).not.toContain('11111111111');
  });

  it('menor de idade devolve UNDERAGE e o CPF já cadastrado, CPF_ALREADY_REGISTERED (CAD-01, CAD-02)', async () => {
    const api = await buildApi();
    const token = await startDraft(api);
    const minor = await request(api.app)
      .put('/v1/registration-drafts/current/personal-data')
      .set(TOKEN, token)
      .send({ ...ANA, birthDate: '2010-01-01' });
    expect(minor.status).toBe(422);
    expect(minor.body.code).toBe('UNDERAGE');

    await fillDraft(api, token);
    await request(api.app)
      .post('/v1/accounts')
      .set(TOKEN, token)
      .send({ password: GOOD_PASSWORD })
      .expect(201);

    const other = await startDraft(api);
    const dup = await request(api.app)
      .put('/v1/registration-drafts/current/personal-data')
      .set(TOKEN, other)
      .send(ANA);
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('CPF_ALREADY_REGISTERED');
  });

  it('código errado informa as tentativas restantes; reenvio antes de 60 s devolve RATE_LIMITED com retryAt (CAD-04)', async () => {
    const api = await buildApi();
    const token = await startDraft(api);
    await request(api.app)
      .post('/v1/registration-drafts/current/phone-codes')
      .set(TOKEN, token)
      .send({ phone: '+5511912345678' })
      .expect(202);

    const wrong = await request(api.app)
      .post('/v1/registration-drafts/current/phone-verifications')
      .set(TOKEN, token)
      .send({ code: '123456' });
    expect(wrong.status).toBe(422);
    expect(wrong.body).toMatchObject({ code: 'WRONG_CODE', attemptsLeft: 4 });

    const resend = await request(api.app)
      .post('/v1/registration-drafts/current/phone-codes')
      .set(TOKEN, token)
      .send({ phone: '+5511912345678' });
    expect(resend.status).toBe(429);
    expect(resend.body).toMatchObject({ code: 'RATE_LIMITED', retryAt: expect.any(String) });

    const badPhone = await request(api.app)
      .post('/v1/registration-drafts/current/phone-codes')
      .set(TOKEN, token)
      .send({ phone: '+551131234567' });
    expect(badPhone.status).toBe(400);
  });

  it('aceite de versão que não é a vigente é recusado (CRED-02)', async () => {
    const api = await buildApi();
    const token = await startDraft(api);
    const res = await request(api.app)
      .put('/v1/registration-drafts/current/consents')
      .set(TOKEN, token)
      .send({ acceptances: [{ documentType: 'TERMS_OF_USE', documentVersion: '0.9.0' }] });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('DOCUMENT_VERSION_NOT_CURRENT');
  });

  it('conta com rascunho incompleto devolve DRAFT_INCOMPLETE com as etapas que faltam (R-ACC-01)', async () => {
    const api = await buildApi();
    const token = await startDraft(api);
    const res = await request(api.app)
      .post('/v1/accounts')
      .set(TOKEN, token)
      .send({ password: GOOD_PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'DRAFT_INCOMPLETE',
      missingSteps: ['PERSONAL_DATA', 'ADDRESS', 'PHONE', 'PHONE_CODE', 'CONSENTS'],
    });
  });

  it('senha fraca ou com o CPF devolve WEAK_PASSWORD com os motivos; a checagem é limitada por rascunho (CRED-01)', async () => {
    const api = await buildApi();
    const token = await startDraft(api);
    await request(api.app)
      .put('/v1/registration-drafts/current/personal-data')
      .set(TOKEN, token)
      .send(ANA)
      .expect(200);

    const withCpf = await request(api.app)
      .post('/v1/password-checks')
      .set(TOKEN, token)
      .send({ password: `abc${ANA.cpf}` });
    expect(withCpf.status).toBe(422);
    expect(withCpf.body.code).toBe('WEAK_PASSWORD');
    expect(withCpf.body.reasons).toContain('CONTAINS_CPF');

    const short = await request(api.app)
      .post('/v1/password-checks')
      .set(TOKEN, token)
      .send({ password: 'curta' });
    expect(short.status).toBe(422);
    expect(short.body.code).toBe('WEAK_PASSWORD');

    await request(api.app)
      .post('/v1/password-checks')
      .set(TOKEN, token)
      .send({ password: GOOD_PASSWORD })
      .expect(200);
    const limited = await request(api.app)
      .post('/v1/password-checks')
      .set(TOKEN, token)
      .send({ password: GOOD_PASSWORD });
    expect(limited.status).toBe(429);
  });

  it('senha vazada devolve BREACHED_PASSWORD (CRED-01, R-PWD-04)', async () => {
    const api = await buildApi();
    const token = await startDraft(api);
    api.breach.next = { result: 'BREACHED' };
    const res = await request(api.app)
      .post('/v1/password-checks')
      .set(TOKEN, token)
      .send({ password: GOOD_PASSWORD });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('BREACHED_PASSWORD');
  });

  it('recomeçar apaga o rascunho e o token deixa de valer (R-DRF-05)', async () => {
    const api = await buildApi();
    const token = await startDraft(api);
    await request(api.app).delete('/v1/registration-drafts/current').set(TOKEN, token).expect(204);
    await request(api.app).get('/v1/registration-drafts/current').set(TOKEN, token).expect(404);
    expect(api.drafts.rows.size).toBe(0);
  });

  it('limita a criação de rascunhos por IP (R-RL-01)', async () => {
    const api = await buildApi({ limits: { draftCreatePerIpHour: 2 } });
    await startDraft(api);
    await startDraft(api);
    const res = await request(api.app).post('/v1/registration-drafts');
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('RATE_LIMITED');
  });

  it('documentos vigentes são públicos e trazem o hash do conteúdo', async () => {
    const api = await buildApi();
    const res = await request(api.app).get('/v1/consent-documents/current').expect(200);
    expect(res.body.map((d: { documentType: string }) => d.documentType).sort()).toEqual([
      'PRIVACY_POLICY',
      'TERMS_OF_USE',
    ]);
    expect(res.body[0].contentHash).toMatch(/^[0-9a-f]{64}$/);
  });
});
