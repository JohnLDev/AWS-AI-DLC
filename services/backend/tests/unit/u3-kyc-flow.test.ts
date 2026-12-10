import request from 'supertest';
import {
  ProviderAuthError,
  ProviderCircuitOpenError,
  ProviderUnavailableError,
} from '../../src/modules/kyc/domain/provider-errors';
import { signWebhook, buildU3, WEBHOOK_SECRET, type U3 } from '../support/u3-memory';

const ACCOUNT_HEADER = 'x-test-account';

interface Setup {
  u3: U3;
  accountId: string;
}

function setup(
  options: Parameters<typeof buildU3>[0] = {},
  account: Parameters<U3['store']['seedAccount']>[0] = {},
): Setup {
  const u3 = buildU3(options);
  const { id } = u3.store.seedAccount(account);
  return { u3, accountId: id };
}

const as = (accountId: string) => ({ [ACCOUNT_HEADER]: accountId });

async function startSession(u3: U3, accountId: string) {
  const res = await request(u3.app).post('/v1/kyc/sessions').set(as(accountId)).send({}).expect(201);
  return res.body as { sessionToken: string; provider: string };
}

function activeSession(u3: U3, accountId: string) {
  const session = u3.store
    .sessionsOf(accountId)
    .find((s) => ['ABERTA', 'SDK_CONCLUIDO', 'EM_ANALISE'].includes(s.status));
  if (!session) throw new Error('no active session');
  return session;
}

let eventCounter = 0;
async function postWebhook(
  u3: U3,
  payload: Record<string, unknown>,
  over: { secret?: string; at?: Date; tamper?: boolean } = {},
) {
  eventCounter += 1;
  const body = { webhook_type: 'status.updated', event_id: `evt-${eventCounter}`, ...payload };
  const signed = signWebhook(body, over.at ?? u3.clock.now(), over.secret);
  const raw = over.tamper ? signed.raw.replace('Approved', 'Declined') : signed.raw;
  return request(u3.app).post('/v1/webhooks/didit').set(signed.headers).send(raw);
}

const statusOf = (u3: U3, accountId: string) => u3.store.account(accountId).status;

describe('KYC-01: início da sessão', () => {
  it('cria a sessão e devolve só o token do SDK', async () => {
    const { u3, accountId } = setup();
    const body = await startSession(u3, accountId);
    expect(body.sessionToken).toBe('token-1');
    expect(body.provider).toBe('didit');
    const session = activeSession(u3, accountId);
    expect(session).toMatchObject({ status: 'ABERTA', attempt: 0, provider: 'didit' });
    expect(JSON.stringify(body)).not.toContain(session.providerSessionId);
    expect(u3.provider.created).toEqual([{ accountId }]);
  });

  it('exige autenticação', async () => {
    const { u3 } = setup();
    await request(u3.app).post('/v1/kyc/sessions').send({}).expect(401);
  });

  it('IDOR: o accountId do corpo de outra conta é recusado e nada é criado', async () => {
    const { u3, accountId } = setup();
    const other = u3.store.seedAccount();
    const res = await request(u3.app)
      .post('/v1/kyc/sessions')
      .set(as(accountId))
      .send({ accountId: other.id })
      .expect(403);
    expect(res.body.code).toBe('FORBIDDEN');
    expect(u3.provider.created).toHaveLength(0);
    expect(u3.store.sessionsOf(other.id)).toHaveLength(0);
  });

  it('o mesmo accountId do token é aceito', async () => {
    const { u3, accountId } = setup();
    await request(u3.app).post('/v1/kyc/sessions').set(as(accountId)).send({ accountId }).expect(201);
  });

  it('campos desconhecidos no corpo são recusados', async () => {
    const { u3, accountId } = setup();
    const res = await request(u3.app)
      .post('/v1/kyc/sessions')
      .set(as(accountId))
      .send({ status: 'APROVADA' })
      .expect(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it.each(['EM_ANALISE', 'APROVADA', 'NEGADA'] as const)('conta %s não inicia validação', async (status) => {
    const { u3, accountId } = setup({}, { status });
    const res = await request(u3.app).post('/v1/kyc/sessions').set(as(accountId)).send({}).expect(409);
    expect(res.body.code).toBe('KYC_NOT_ALLOWED');
    expect(u3.provider.created).toHaveLength(0);
  });

  it('conta desconhecida recebe 401', async () => {
    const { u3 } = setup();
    await request(u3.app)
      .post('/v1/kyc/sessions')
      .set(as('00000000-0000-4000-8000-000000000000'))
      .send({})
      .expect(401);
  });

  it('uma nova sessão substitui a anterior e só uma fica ativa (R-SES-01)', async () => {
    const { u3, accountId } = setup();
    await startSession(u3, accountId);
    const first = activeSession(u3, accountId);
    await startSession(u3, accountId);
    const sessions = u3.store.sessionsOf(accountId);
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s) => s.status === 'ABERTA')).toHaveLength(1);
    expect(sessions.find((s) => s.id === first.id)?.status).toBe('SUBSTITUIDA');
  });

  it('limite de taxa por conta', async () => {
    const { u3, accountId } = setup({ limits: { sessionPerAccountHour: 2 } });
    await startSession(u3, accountId);
    await startSession(u3, accountId);
    const res = await request(u3.app).post('/v1/kyc/sessions').set(as(accountId)).send({}).expect(429);
    expect(res.body.code).toBe('RATE_LIMITED');
  });

  it('Didit fora do ar: 503 com o Retry-After e nenhuma sessão gravada', async () => {
    const { u3, accountId } = setup();
    u3.provider.nextCreateError = new ProviderUnavailableError('down', 30);
    const res = await request(u3.app).post('/v1/kyc/sessions').set(as(accountId)).send({}).expect(503);
    expect(res.body.code).toBe('PROVIDER_UNAVAILABLE');
    expect(res.body.retryAt).toBe(new Date(u3.clock.now().getTime() + 30_000).toISOString());
    expect(u3.store.sessionsOf(accountId)).toHaveLength(0);
  });

  it('circuito aberto: 503 sem retryAt', async () => {
    const { u3, accountId } = setup();
    u3.provider.nextCreateError = new ProviderCircuitOpenError();
    const res = await request(u3.app).post('/v1/kyc/sessions').set(as(accountId)).send({}).expect(503);
    expect(res.body.retryAt).toBeUndefined();
  });

  it('credencial recusada: 503 para a pessoa e erro no log, sem a chave', async () => {
    const { u3, accountId } = setup();
    u3.provider.nextCreateError = new ProviderAuthError(402);
    const res = await request(u3.app).post('/v1/kyc/sessions').set(as(accountId)).send({}).expect(503);
    expect(res.body.code).toBe('PROVIDER_UNAVAILABLE');
    expect(u3.text()).toContain('KYC_PROVIDER_AUTH_FAILED');
    expect(res.text).not.toMatch(/402|credential/i);
  });

  it('falha ao gravar a sessão: erro 500, log sem o id inteiro e nenhuma sessão', async () => {
    const { u3, accountId } = setup();
    u3.store.failNext = new Error('db down');
    await request(u3.app).post('/v1/kyc/sessions').set(as(accountId)).send({}).expect(500);
    expect(u3.store.sessionsOf(accountId)).toHaveLength(0);
    expect(u3.text()).toContain('KYC_SESSION_NOT_SAVED');
    expect(u3.text()).not.toContain(u3.provider.created.length ? 'ps-1-' : '@@');
  });
});

describe('KYC-02: aviso de conclusão do SDK', () => {
  it('marca a sessão como concluída e repetir o aviso não muda nada', async () => {
    const { u3, accountId } = setup();
    await startSession(u3, accountId);
    await request(u3.app)
      .post('/v1/kyc/sessions/current/sdk-completions')
      .set(as(accountId))
      .send({ sdkResult: 'completed' })
      .expect(204);
    const first = activeSession(u3, accountId);
    expect(first.status).toBe('SDK_CONCLUIDO');
    u3.clock.advance(60_000);
    await request(u3.app)
      .post('/v1/kyc/sessions/current/sdk-completions')
      .set(as(accountId))
      .send({})
      .expect(204);
    expect(activeSession(u3, accountId).sdkFinishedAt).toEqual(first.sdkFinishedAt);
  });

  it('o resultado do SDK nunca muda o status da conta (R-STS-05)', async () => {
    const { u3, accountId } = setup();
    await startSession(u3, accountId);
    await request(u3.app)
      .post('/v1/kyc/sessions/current/sdk-completions')
      .set(as(accountId))
      .send({ sdkResult: 'approved' })
      .expect(204);
    expect(statusOf(u3, accountId)).toBe('AGUARDANDO_VALIDACAO');
    expect(u3.store.state.history).toHaveLength(0);
  });

  it('sem sessão ativa: 409', async () => {
    const { u3, accountId } = setup();
    const res = await request(u3.app)
      .post('/v1/kyc/sessions/current/sdk-completions')
      .set(as(accountId))
      .send({})
      .expect(409);
    expect(res.body.code).toBe('NO_ACTIVE_SESSION');
  });

  it('se o webhook chegou antes, o aviso não é erro', async () => {
    const { u3, accountId } = setup();
    await startSession(u3, accountId);
    const session = activeSession(u3, accountId);
    await postWebhook(u3, {
      session_id: session.providerSessionId,
      status: 'Approved',
      vendor_data: accountId,
    }).then((r) => expect(r.status).toBe(200));
    await request(u3.app)
      .post('/v1/kyc/sessions/current/sdk-completions')
      .set(as(accountId))
      .send({})
      .expect(204);
  });

  it('IDOR e validação', async () => {
    const { u3, accountId } = setup();
    const other = u3.store.seedAccount();
    await startSession(u3, accountId);
    await request(u3.app)
      .post('/v1/kyc/sessions/current/sdk-completions')
      .set(as(accountId))
      .send({ accountId: other.id })
      .expect(403);
    await request(u3.app)
      .post('/v1/kyc/sessions/current/sdk-completions')
      .set(as(accountId))
      .send({ sdkResult: 'x'.repeat(33) })
      .expect(400);
    await request(u3.app).post('/v1/kyc/sessions/current/sdk-completions').send({}).expect(401);
  });

  it('limite de taxa', async () => {
    const { u3, accountId } = setup({ limits: { sdkDonePerAccountHour: 1 } });
    await startSession(u3, accountId);
    await request(u3.app)
      .post('/v1/kyc/sessions/current/sdk-completions')
      .set(as(accountId))
      .send({})
      .expect(204);
    await request(u3.app)
      .post('/v1/kyc/sessions/current/sdk-completions')
      .set(as(accountId))
      .send({})
      .expect(429);
  });
});

describe('KYC-03: webhook da Didit', () => {
  async function started(
    options: Parameters<typeof buildU3>[0] = {},
    account: Parameters<U3['store']['seedAccount']>[0] = {},
  ) {
    const ctx = setup(options, account);
    await startSession(ctx.u3, ctx.accountId);
    const session = activeSession(ctx.u3, ctx.accountId);
    const hook = (status: string, extra: Record<string, unknown> = {}) =>
      postWebhook(ctx.u3, {
        session_id: session.providerSessionId,
        status,
        vendor_data: ctx.accountId,
        ...extra,
      });
    return { ...ctx, session, hook };
  }

  it('Approved aprova a conta, resolve a sessão e grava histórico e evento', async () => {
    const { u3, accountId, hook, session } = await started();
    await hook('Approved').then((r) => expect(r.status).toBe(200));
    expect(statusOf(u3, accountId)).toBe('APROVADA');
    expect(u3.store.state.sessions.get(session.id)?.status).toBe('RESOLVIDA');
    expect(u3.store.state.history).toEqual([
      expect.objectContaining({ from: 'AGUARDANDO_VALIDACAO', to: 'APROVADA', origin: 'webhook' }),
    ]);
    expect(u3.store.outboxEvents).toEqual([
      expect.objectContaining({
        type: 'AccountStatusChanged',
        payload: { accountId, from: 'AGUARDANDO_VALIDACAO', to: 'APROVADA' },
      }),
    ]);
  });

  it('Declined nega a conta', async () => {
    const { u3, accountId, hook } = await started();
    await hook('Declined').then((r) => expect(r.status).toBe(200));
    expect(statusOf(u3, accountId)).toBe('NEGADA');
  });

  it('In Review coloca em análise, e a decisão final vem depois', async () => {
    const { u3, accountId, hook, session } = await started();
    await hook('In Review');
    expect(statusOf(u3, accountId)).toBe('EM_ANALISE');
    expect(u3.store.state.sessions.get(session.id)?.status).toBe('EM_ANALISE');
    await hook('Approved');
    expect(statusOf(u3, accountId)).toBe('APROVADA');
    expect(u3.store.state.history.map((h) => h.to)).toEqual(['EM_ANALISE', 'APROVADA']);
  });

  it('o mesmo event_id duas vezes gera uma só mudança (R-WHK-08)', async () => {
    const { u3, accountId, session } = await started();
    const send = () =>
      postWebhook(u3, {
        event_id: 'same',
        session_id: session.providerSessionId,
        status: 'Approved',
        vendor_data: accountId,
      });
    await send().then((r) => expect(r.status).toBe(200));
    await send().then((r) => expect(r.status).toBe(200));
    expect(u3.store.state.history).toHaveLength(1);
    expect(u3.store.outboxEvents).toHaveLength(1);
  });

  it('o mesmo resultado em eventos diferentes não repete a transição', async () => {
    const { u3, hook } = await started();
    await hook('Approved');
    await hook('Approved');
    expect(u3.store.state.history).toHaveLength(1);
    expect([...u3.store.state.events.values()].map((e) => e.outcome).sort()).toEqual([
      'APPLIED',
      'NO_CHANGE',
    ]);
  });

  it('assinatura inválida: 401 e nada muda', async () => {
    const { u3, accountId, session } = await started();
    const res = await postWebhook(
      u3,
      { session_id: session.providerSessionId, status: 'Approved', vendor_data: accountId },
      { secret: 'outro-segredo-0123456789abcdef0123456789' },
    );
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
    expect(statusOf(u3, accountId)).toBe('AGUARDANDO_VALIDACAO');
    expect(u3.store.state.events.size).toBe(0);
  });

  it('corpo alterado depois de assinado: 401', async () => {
    const { u3, accountId, session } = await started();
    const res = await postWebhook(
      u3,
      { session_id: session.providerSessionId, status: 'Approved', vendor_data: accountId },
      { tamper: true },
    );
    expect(res.status).toBe(401);
    expect(statusOf(u3, accountId)).toBe('AGUARDANDO_VALIDACAO');
  });

  it('carimbo de tempo antigo (replay): 401', async () => {
    const { u3, accountId, session } = await started();
    const res = await postWebhook(
      u3,
      { session_id: session.providerSessionId, status: 'Approved', vendor_data: accountId },
      { at: new Date(u3.clock.now().getTime() - 10 * 60_000) },
    );
    expect(res.status).toBe(401);
  });

  it('sem segredo configurado, tudo é recusado, mesmo com HMAC de chave vazia', async () => {
    const { u3, accountId, session } = await started({ webhookSecret: undefined });
    const res = await postWebhook(
      u3,
      { session_id: session.providerSessionId, status: 'Approved', vendor_data: accountId },
      { secret: '' },
    );
    expect(res.status).toBe(401);
    expect(statusOf(u3, accountId)).toBe('AGUARDANDO_VALIDACAO');
  });

  it('assinatura válida com envelope incompleto: 400', async () => {
    const { u3 } = await started();
    const res = await postWebhook(u3, { status: 'Approved' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('corpo vazio: 400. Corpo acima de 1 MB: 413', async () => {
    const { u3 } = await started();
    await request(u3.app)
      .post('/v1/webhooks/didit')
      .set('content-type', 'application/json')
      .send('')
      .expect(400);
    const big = JSON.stringify({ filler: 'x'.repeat(1_048_700) });
    const res = await request(u3.app)
      .post('/v1/webhooks/didit')
      .set('content-type', 'application/json')
      .send(big);
    expect(res.status).toBe(413);
  });

  it('sessão desconhecida: 200 e evento registrado sem mudar nada', async () => {
    const { u3, accountId } = await started();
    await postWebhook(u3, {
      event_id: 'unk',
      session_id: 'nao-existe',
      status: 'Approved',
      vendor_data: accountId,
    }).then((r) => expect(r.status).toBe(200));
    expect(statusOf(u3, accountId)).toBe('AGUARDANDO_VALIDACAO');
    expect(u3.store.state.events.get('unk')?.outcome).toBe('SESSION_UNKNOWN');
    expect(u3.text()).toContain('KYC_SESSION_UNKNOWN');
  });

  it('vendor_data de outra conta: sem mudança e evento VENDOR_MISMATCH', async () => {
    const { u3, accountId, session } = await started();
    const other = u3.store.seedAccount();
    await postWebhook(u3, {
      event_id: 'vm',
      session_id: session.providerSessionId,
      status: 'Approved',
      vendor_data: other.id,
    }).then((r) => expect(r.status).toBe(200));
    expect(statusOf(u3, accountId)).toBe('AGUARDANDO_VALIDACAO');
    expect(statusOf(u3, other.id)).toBe('AGUARDANDO_VALIDACAO');
    expect(u3.store.state.events.get('vm')?.outcome).toBe('VENDOR_MISMATCH');
  });

  it('transição proibida: conta aprovada recebe Declined e continua aprovada, com alarme', async () => {
    const { u3, accountId, hook } = await started();
    await hook('Approved');
    await hook('Declined').then((r) => expect(r.status).toBe(200));
    expect(statusOf(u3, accountId)).toBe('APROVADA');
    expect([...u3.store.state.events.values()].some((e) => e.outcome === 'INVALID_TRANSITION')).toBe(true);
    expect(u3.text()).toContain('INVALID_TRANSITION');
  });

  it('conta negada não volta a aprovada por webhook', async () => {
    const { u3, accountId, hook } = await started();
    await hook('Declined');
    await hook('Approved');
    expect(statusOf(u3, accountId)).toBe('NEGADA');
  });

  it('sessão substituída: o evento não muda a conta', async () => {
    const { u3, accountId, hook } = await started();
    await startSession(u3, accountId);
    await hook('Approved').then((r) => expect(r.status).toBe(200));
    expect(statusOf(u3, accountId)).toBe('AGUARDANDO_VALIDACAO');
    expect([...u3.store.state.events.values()].at(-1)?.outcome).toBe('SESSION_SUPERSEDED');
  });

  it.each(['Abandoned', 'Expired'])('%s encerra a sessão sem mexer na conta', async (status) => {
    const { u3, accountId, hook, session } = await started();
    await hook(status).then((r) => expect(r.status).toBe(200));
    expect(statusOf(u3, accountId)).toBe('AGUARDANDO_VALIDACAO');
    expect(u3.store.state.sessions.get(session.id)?.status).toBe('ENCERRADA');
  });

  it('status pendentes são aceitos sem efeito e sem registro', async () => {
    const { u3, hook } = await started();
    await hook('In Progress').then((r) => expect(r.status).toBe(200));
    await hook('Not Started').then((r) => expect(r.status).toBe(200));
    expect(u3.store.state.events.size).toBe(0);
  });

  it('status desconhecido é registrado e ignorado', async () => {
    const { u3, accountId, hook } = await started();
    await hook('Resubmitted').then((r) => expect(r.status).toBe(200));
    expect(statusOf(u3, accountId)).toBe('AGUARDANDO_VALIDACAO');
    expect([...u3.store.state.events.values()][0]?.outcome).toBe('IGNORED_STATUS');
  });

  it('outros tipos de webhook são aceitos sem efeito', async () => {
    const { u3, accountId, session } = await started();
    await postWebhook(u3, {
      webhook_type: 'data.updated',
      session_id: session.providerSessionId,
      status: 'Approved',
      vendor_data: accountId,
    }).then((r) => expect(r.status).toBe(200));
    expect(statusOf(u3, accountId)).toBe('AGUARDANDO_VALIDACAO');
  });

  it('limite de taxa por origem', async () => {
    const { u3 } = await started({ limits: { webhookPerOriginMinute: 2 } });
    const fire = () =>
      request(u3.app).post('/v1/webhooks/didit').set('content-type', 'application/json').send('{}');
    await fire();
    await fire();
    await fire().then((r) => expect(r.status).toBe(429));
  });

  it('o log das rejeições não leva corpo, assinatura nem segredo e é amostrado', async () => {
    const { u3 } = await started();
    for (let i = 0; i < 5; i += 1) {
      await postWebhook(
        u3,
        { session_id: 'x', status: 'Approved' },
        { secret: 'errado-0123456789abcdef0123456789abcdef' },
      );
    }
    const rejected = u3.lines.filter((l) => l.code === 'WEBHOOK_REJECTED');
    expect(rejected).toHaveLength(1);
    const text = u3.text();
    expect(text).not.toContain(WEBHOOK_SECRET);
    expect(text).not.toMatch(/[0-9a-f]{64}/);
  });

  it('com o mock ativo a decisão vem do CPF, com origem mock', async () => {
    const ctx = await started({ mockActive: true }, { cpf: '11111111115' });
    await ctx.hook('Approved');
    expect(statusOf(ctx.u3, ctx.accountId)).toBe('NEGADA');
    expect(ctx.u3.store.state.history[0]?.origin).toBe('mock');
  });

  it('com o mock ativo, CPF final 8 vai a análise', async () => {
    const ctx = await started({ mockActive: true }, { cpf: '11111111118' });
    await ctx.hook('Approved');
    expect(statusOf(ctx.u3, ctx.accountId)).toBe('EM_ANALISE');
  });

  it('falha no meio da transação desfaz tudo e o evento pode ser repetido', async () => {
    const { u3, accountId, session } = await started();
    u3.store.failNext = new Error('boom');
    const payload = {
      event_id: 'retry-me',
      session_id: session.providerSessionId,
      status: 'Approved',
      vendor_data: accountId,
    };
    await postWebhook(u3, payload).then((r) => expect(r.status).toBe(500));
    expect(statusOf(u3, accountId)).toBe('AGUARDANDO_VALIDACAO');
    expect(u3.store.state.events.size).toBe(0);
    expect(u3.store.state.outbox).toHaveLength(0);
    await postWebhook(u3, payload).then((r) => expect(r.status).toBe(200));
    expect(statusOf(u3, accountId)).toBe('APROVADA');
  });

  it('dois webhooks simultâneos de eventos distintos geram uma só mudança', async () => {
    const { u3, accountId, session } = await started();
    const send = (event_id: string) =>
      postWebhook(u3, {
        event_id,
        session_id: session.providerSessionId,
        status: 'Approved',
        vendor_data: accountId,
      });
    const results = await Promise.all([send('a'), send('b')]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(u3.store.state.history).toHaveLength(1);
  });
});
