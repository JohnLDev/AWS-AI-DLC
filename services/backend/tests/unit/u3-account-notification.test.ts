import request from 'supertest';
import type { AccountView } from '@kyc/shared';
import { PushUnavailableError } from '../../src/modules/notification/domain/push-errors';
import { PUSH_MESSAGE } from '../../src/modules/notification/domain/push';
import { buildU3, signWebhook, type U3 } from '../support/u3-memory';

const as = (accountId: string) => ({ 'x-test-account': accountId });
const TOKEN_A = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaa]';
const TOKEN_B = 'ExponentPushToken[bbbbbbbbbbbbbbbbbbbb]';
const DECLINED_AT = new Date('2026-09-10T12:00:00.000Z');

function declinedAccount(u3: U3, over: { retryCount?: number; declinedAt?: Date } = {}) {
  const account = u3.store.seedAccount({ status: 'NEGADA', retryCount: over.retryCount ?? 0 });
  u3.store.seedHistory({
    accountId: account.id,
    from: 'AGUARDANDO_VALIDACAO',
    to: 'NEGADA',
    origin: 'webhook',
    occurredAt: over.declinedAt ?? DECLINED_AT,
  });
  return account;
}

function getMe(u3: U3, accountId: string) {
  return request(u3.app).get('/v1/accounts/me').set(as(accountId));
}

describe('KYC-05: GET /v1/accounts/me', () => {
  it('exige autenticação', async () => {
    const u3 = buildU3();
    await request(u3.app).get('/v1/accounts/me').expect(401);
  });

  it('conta nova começa o KYC e a resposta tem só os campos combinados', async () => {
    const u3 = buildU3();
    const { id } = u3.store.seedAccount();
    const res = await getMe(u3, id).expect(200);
    expect(res.body).toEqual({
      accountId: id,
      status: 'AGUARDANDO_VALIDACAO',
      nextStep: 'START_KYC',
      retriesLeft: 3,
      resultDelayed: false,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/cpf|52998224725|name|email/i);
  });

  it('a conta vem do token, e um accountId na consulta é ignorado (IDOR)', async () => {
    const u3 = buildU3();
    const mine = u3.store.seedAccount({ status: 'APROVADA' });
    const other = u3.store.seedAccount({ status: 'NEGADA' });
    const res = await request(u3.app)
      .get(`/v1/accounts/me?accountId=${other.id}`)
      .set(as(mine.id))
      .expect(200);
    expect(res.body.accountId).toBe(mine.id);
    expect(res.body.nextStep).toBe('HOME');
  });

  it('sessão com SDK concluído espera o resultado', async () => {
    const u3 = buildU3();
    const { id } = u3.store.seedAccount();
    await request(u3.app).post('/v1/kyc/sessions').set(as(id)).send({}).expect(201);
    await request(u3.app).post('/v1/kyc/sessions/current/sdk-completions').set(as(id)).send({}).expect(204);
    const res = await getMe(u3, id).expect(200);
    expect(res.body).toMatchObject({ nextStep: 'WAIT_RESULT', resultDelayed: false });
  });

  it.each([
    ['EM_ANALISE', 'IN_REVIEW'],
    ['APROVADA', 'HOME'],
  ] as const)('conta %s indica %s', async (status, nextStep) => {
    const u3 = buildU3();
    const { id } = u3.store.seedAccount({ status });
    const res = await getMe(u3, id).expect(200);
    expect(res.body.nextStep).toBe(nextStep);
  });

  it('negada: aguardar o prazo, poder tentar e esgotar as tentativas', async () => {
    const u3 = buildU3();
    u3.clock.current = new Date('2026-10-01T00:00:00.000Z');
    const waiting = declinedAccount(u3);
    const body = (await getMe(u3, waiting.id).expect(200)).body as AccountView;
    expect(body).toMatchObject({
      nextStep: 'DECLINED_RETRY_LATER',
      retryAvailableAt: '2026-12-10T12:00:00.000Z',
      retriesLeft: 3,
    });
    u3.clock.current = new Date('2026-12-10T12:00:00.000Z');
    expect((await getMe(u3, waiting.id)).body).toMatchObject({ nextStep: 'DECLINED_CAN_RETRY' });
    const exhausted = declinedAccount(u3, { retryCount: 3 });
    expect((await getMe(u3, exhausted.id)).body).toMatchObject({
      nextStep: 'DECLINED_FINAL',
      retriesLeft: 0,
    });
  });

  it('a desistência da consulta periódica aparece como resultDelayed', async () => {
    const u3 = buildU3();
    const { id } = u3.store.seedAccount();
    await request(u3.app).post('/v1/kyc/sessions').set(as(id)).send({}).expect(201);
    const session = u3.store.sessionsOf(id)[0]!;
    u3.store.seedSession({
      ...session,
      status: 'SDK_CONCLUIDO',
      sdkFinishedAt: u3.clock.now(),
      pollStoppedAt: u3.clock.now(),
    });
    expect((await getMe(u3, id)).body).toMatchObject({ nextStep: 'WAIT_RESULT', resultDelayed: true });
  });

  it('limite de taxa por conta', async () => {
    const u3 = buildU3({ limits: { accountReadPerAccountMinute: 2 } });
    const { id } = u3.store.seedAccount();
    await getMe(u3, id).expect(200);
    await getMe(u3, id).expect(200);
    await getMe(u3, id).expect(429);
  });

  it('conta desconhecida: 401', async () => {
    const u3 = buildU3();
    await getMe(u3, '00000000-0000-4000-8000-000000000000').expect(401);
  });
});

describe('KYC-08: nova tentativa', () => {
  const retry = (u3: U3, accountId: string, body: object = {}) =>
    request(u3.app).post('/v1/accounts/me/kyc-retries').set(as(accountId)).send(body);

  it('antes do prazo: 422 com o instante liberado, e nada muda', async () => {
    const u3 = buildU3();
    u3.clock.current = new Date('2026-12-10T11:59:59.999Z');
    const account = declinedAccount(u3);
    const res = await retry(u3, account.id).expect(422);
    expect(res.body).toMatchObject({ code: 'RETRY_TOO_EARLY', retryAt: '2026-12-10T12:00:00.000Z' });
    expect(account.status).toBe('NEGADA');
    expect(u3.store.state.history).toHaveLength(1);
  });

  it('no instante exato: libera, soma 1 e volta a aguardar a validação', async () => {
    const u3 = buildU3();
    u3.clock.current = new Date('2026-12-10T12:00:00.000Z');
    const account = declinedAccount(u3);
    const res = await retry(u3, account.id).expect(200);
    expect(res.body).toMatchObject({ status: 'AGUARDANDO_VALIDACAO', nextStep: 'START_KYC', retriesLeft: 2 });
    expect(u3.store.account(account.id)).toMatchObject({ status: 'AGUARDANDO_VALIDACAO', retryCount: 1 });
    expect(u3.store.state.history.at(-1)).toMatchObject({
      from: 'NEGADA',
      to: 'AGUARDANDO_VALIDACAO',
      origin: 'nova_tentativa',
    });
    expect(u3.store.outboxEvents.at(-1)?.payload).toEqual({
      accountId: account.id,
      from: 'NEGADA',
      to: 'AGUARDANDO_VALIDACAO',
    });
  });

  it('depois da nova tentativa uma nova sessão começa na tentativa seguinte', async () => {
    const u3 = buildU3();
    u3.clock.current = new Date('2026-12-10T12:00:00.000Z');
    const account = declinedAccount(u3);
    await retry(u3, account.id).expect(200);
    await request(u3.app).post('/v1/kyc/sessions').set(as(account.id)).send({}).expect(201);
    expect(u3.store.sessionsOf(account.id)[0]?.attempt).toBe(1);
  });

  it('a quarta nova tentativa é recusada', async () => {
    const u3 = buildU3();
    u3.clock.current = new Date('2027-12-10T12:00:00.000Z');
    const account = declinedAccount(u3, { retryCount: 3 });
    const res = await retry(u3, account.id).expect(422);
    expect(res.body.code).toBe('RETRY_LIMIT_REACHED');
  });

  it.each(['AGUARDANDO_VALIDACAO', 'EM_ANALISE', 'APROVADA'] as const)(
    'conta %s não pode tentar de novo',
    async (status) => {
      const u3 = buildU3();
      const { id } = u3.store.seedAccount({ status });
      const res = await retry(u3, id).expect(409);
      expect(res.body.code).toBe('NOT_DECLINED');
    },
  );

  it('IDOR: o accountId de outra conta é recusado', async () => {
    const u3 = buildU3();
    u3.clock.current = new Date('2027-01-01T00:00:00.000Z');
    const mine = declinedAccount(u3);
    const other = declinedAccount(u3);
    await retry(u3, mine.id, { accountId: other.id }).expect(403);
    expect(u3.store.account(other.id).status).toBe('NEGADA');
    await retry(u3, mine.id, { extra: 1 }).expect(400);
    await request(u3.app).post('/v1/accounts/me/kyc-retries').send({}).expect(401);
  });

  it('o prazo curto vale só quando configurado em segundos', async () => {
    const u3 = buildU3({ retryWait: { months: 3, seconds: 30 } });
    u3.clock.current = new Date(DECLINED_AT.getTime() + 29_000);
    const account = declinedAccount(u3);
    await retry(u3, account.id).expect(422);
    u3.clock.advance(1_000);
    await retry(u3, account.id).expect(200);
  });

  it('duas chamadas simultâneas gastam uma tentativa só', async () => {
    const u3 = buildU3();
    u3.clock.current = new Date('2027-01-01T00:00:00.000Z');
    const account = declinedAccount(u3);
    const results = await Promise.all([retry(u3, account.id), retry(u3, account.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(u3.store.account(account.id).retryCount).toBe(1);
  });

  it('limite de taxa por conta', async () => {
    const u3 = buildU3({ limits: { retryPerAccountHour: 1 } });
    const { id } = u3.store.seedAccount();
    await retry(u3, id).expect(409);
    await retry(u3, id).expect(429);
  });
});

describe('NOT-01: token de push', () => {
  const put = (u3: U3, accountId: string, body: object) =>
    request(u3.app).put('/v1/push-tokens/current').set(as(accountId)).send(body);

  it('registra o token da conta', async () => {
    const u3 = buildU3();
    const { id } = u3.store.seedAccount();
    await put(u3, id, { token: TOKEN_A, platform: 'ios' }).expect(204);
    expect(u3.tokens.rows.get(id)).toEqual({ accountId: id, token: TOKEN_A, platform: 'ios' });
  });

  it('uma conta tem um token só: o novo substitui o antigo', async () => {
    const u3 = buildU3();
    const { id } = u3.store.seedAccount();
    await put(u3, id, { token: TOKEN_A, platform: 'ios' }).expect(204);
    await put(u3, id, { token: TOKEN_B, platform: 'android' }).expect(204);
    expect(u3.tokens.rows.size).toBe(1);
    expect(u3.tokens.rows.get(id)?.token).toBe(TOKEN_B);
  });

  it('aparelho compartilhado: o token passa para a conta que registrou por último', async () => {
    const u3 = buildU3();
    const first = u3.store.seedAccount();
    const second = u3.store.seedAccount();
    await put(u3, first.id, { token: TOKEN_A, platform: 'ios' }).expect(204);
    await put(u3, second.id, { token: TOKEN_A, platform: 'ios' }).expect(204);
    expect(u3.tokens.rows.has(first.id)).toBe(false);
    expect(u3.tokens.rows.get(second.id)?.token).toBe(TOKEN_A);
  });

  it.each([
    ['token fora do formato', { token: 'abc', platform: 'ios' }, 400],
    ['plataforma desconhecida', { token: TOKEN_A, platform: 'web' }, 400],
    ['campo extra', { token: TOKEN_A, platform: 'ios', admin: true }, 400],
    ['sem corpo', {}, 400],
  ])('%s', async (_name, body, status) => {
    const u3 = buildU3();
    const { id } = u3.store.seedAccount();
    await put(u3, id, body).expect(status);
    expect(u3.tokens.rows.size).toBe(0);
  });

  it('IDOR, autenticação e limite de taxa', async () => {
    const u3 = buildU3({ limits: { pushTokenPerAccountHour: 1 } });
    const { id } = u3.store.seedAccount();
    const other = u3.store.seedAccount();
    await put(u3, id, { token: TOKEN_A, platform: 'ios', accountId: other.id }).expect(403);
    await request(u3.app)
      .put('/v1/push-tokens/current')
      .send({ token: TOKEN_A, platform: 'ios' })
      .expect(401);
    await put(u3, id, { token: TOKEN_A, platform: 'ios' }).expect(204);
    await put(u3, id, { token: TOKEN_A, platform: 'ios' }).expect(429);
  });

  it('o logout apaga o token, e repetir não é erro', async () => {
    const u3 = buildU3();
    const { id } = u3.store.seedAccount();
    await put(u3, id, { token: TOKEN_A, platform: 'ios' }).expect(204);
    await request(u3.app).delete('/v1/push-tokens/current').set(as(id)).expect(204);
    await request(u3.app).delete('/v1/push-tokens/current').set(as(id)).expect(204);
    expect(u3.tokens.rows.size).toBe(0);
    await request(u3.app).delete('/v1/push-tokens/current').expect(401);
  });
});

describe('NOT-02: aviso quando a análise termina', () => {
  const event = (accountId: string, from: string, to: string, payload?: Record<string, unknown>) => ({
    id: 'evt-1',
    type: 'AccountStatusChanged',
    aggregateId: accountId,
    payload: payload ?? { accountId, from, to },
    status: 'PENDENTE' as never,
    attempts: 0,
    nextAttemptAt: new Date(0),
    correlationId: null,
  });

  async function withToken() {
    const u3 = buildU3();
    const { id } = u3.store.seedAccount();
    await u3.tokens.upsertMovingToken({ accountId: id, token: TOKEN_A, platform: 'ios' });
    return { u3, id };
  }

  it.each(['APROVADA', 'NEGADA'])('EM_ANALISE para %s envia o texto fixo', async (to) => {
    const { u3, id } = await withToken();
    await u3.notifications.handleAccountStatusChanged(event(id, 'EM_ANALISE', to));
    expect(u3.sender.sent).toEqual([{ token: TOKEN_A, message: PUSH_MESSAGE }]);
  });

  it.each([
    ['AGUARDANDO_VALIDACAO', 'APROVADA'],
    ['AGUARDANDO_VALIDACAO', 'NEGADA'],
    ['AGUARDANDO_VALIDACAO', 'EM_ANALISE'],
    ['NEGADA', 'AGUARDANDO_VALIDACAO'],
  ])('%s para %s não envia', async (from, to) => {
    const { u3, id } = await withToken();
    await u3.notifications.handleAccountStatusChanged(event(id, from, to));
    expect(u3.sender.sent).toHaveLength(0);
  });

  it('sem token registrado, não envia e não falha', async () => {
    const u3 = buildU3();
    const { id } = u3.store.seedAccount();
    await u3.notifications.handleAccountStatusChanged(event(id, 'EM_ANALISE', 'APROVADA'));
    expect(u3.sender.sent).toHaveLength(0);
  });

  it('aparelho não registrado: apaga o token e conclui', async () => {
    const { u3, id } = await withToken();
    u3.sender.result = 'DEVICE_NOT_REGISTERED';
    await u3.notifications.handleAccountStatusChanged(event(id, 'EM_ANALISE', 'APROVADA'));
    expect(u3.tokens.rows.size).toBe(0);
  });

  it('falha de envio lança o erro para o outbox repetir, e o token fica', async () => {
    const { u3, id } = await withToken();
    u3.sender.error = new PushUnavailableError('down');
    await expect(
      u3.notifications.handleAccountStatusChanged(event(id, 'EM_ANALISE', 'APROVADA')),
    ).rejects.toBeInstanceOf(PushUnavailableError);
    expect(u3.tokens.rows.size).toBe(1);
    expect(u3.text()).not.toContain(TOKEN_A);
  });

  it('evento malformado é registrado e descartado', async () => {
    const { u3, id } = await withToken();
    await u3.notifications.handleAccountStatusChanged(
      event(id, 'x', 'y', { accountId: id, from: 'XYZ', to: 'APROVADA' }),
    );
    expect(u3.sender.sent).toHaveLength(0);
    expect(u3.text()).toContain('PUSH_EVENT_INVALID');
  });

  it('o consumidor do outbox usa o mesmo tratamento', async () => {
    const { u3, id } = await withToken();
    await u3.notifications.consumer()(event(id, 'EM_ANALISE', 'NEGADA'));
    expect(u3.sender.sent).toHaveLength(1);
  });

  it('só a saída da análise gera aviso: os eventos de um fluxo completo passam pelo consumidor', async () => {
    const { u3, id } = await withToken();
    await request(u3.app).post('/v1/kyc/sessions').set(as(id)).send({}).expect(201);
    const session = u3.store.sessionsOf(id)[0]!;
    for (const [eventId, status] of [
      ['e1', 'In Review'],
      ['e2', 'Approved'],
    ] as const) {
      const signed = signWebhook(
        {
          webhook_type: 'status.updated',
          event_id: eventId,
          session_id: session.providerSessionId,
          status,
          vendor_data: id,
        },
        u3.clock.now(),
      );
      await request(u3.app).post('/v1/webhooks/didit').set(signed.headers).send(signed.raw).expect(200);
    }
    for (const outboxEvent of u3.store.outboxEvents) await u3.notifications.consumer()(outboxEvent);
    expect(u3.store.outboxEvents.map((e) => e.payload.to)).toEqual(['EM_ANALISE', 'APROVADA']);
    expect(u3.sender.sent).toHaveLength(1);
  });
});
