import request from 'supertest';
import { IdentityUnavailableError } from '../../src/modules/auth/domain/identity';
import { tokenHash } from '../../src/modules/auth/domain/cpf-key';
import { cleanAuthTables } from '../../src/modules/auth/jobs/auth-cleanup';
import { CPF_A, CPF_B, CPF_UNKNOWN, PASSWORD, buildU4, type U4 } from '../support/u4-memory';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

const login = (u4: U4, cpf: string, password: string) =>
  request(u4.app).post('/v1/auth/sessions').send({ cpf, password });
const refresh = (u4: U4, refreshToken: string) =>
  request(u4.app).post('/v1/auth/sessions/refresh').send({ refreshToken });
const bearer = (accessToken: string) => ({ authorization: `Bearer ${accessToken}` });

async function signedIn(u4: U4, cpf = CPF_A) {
  const res = await login(u4, cpf, PASSWORD).expect(200);
  return res.body as { accessToken: string; refreshToken: string; accessExpiresIn: number };
}

/** Erros de senha seguidos até travar o CPF no nível 1 (3 tentativas). */
async function lockOnce(u4: U4, cpf = CPF_A) {
  for (let i = 0; i < 3; i += 1) await login(u4, cpf, 'senha errada de teste').expect(401);
}

describe('AUT-01: login com CPF e senha', () => {
  it('devolve só os tokens, grava a família do refresh token e não deixa estado de bloqueio', async () => {
    const u4 = await buildU4();
    const account = await u4.addAccount();
    const res = await login(u4, CPF_A, PASSWORD).expect(200);
    expect(Object.keys(res.body).sort()).toEqual(['accessExpiresIn', 'accessToken', 'refreshToken']);
    expect(res.body.accessExpiresIn).toBe(900);
    const row = u4.families.rows.get(tokenHash(res.body.refreshToken));
    expect(row).toMatchObject({ accountId: account.id, replacedAt: null, revokedAt: null });
    expect(u4.lockoutOf(CPF_A)).toBeUndefined();
    await expect(u4.identity.verifyAccessToken(res.body.accessToken)).resolves.toMatchObject({
      accountId: account.id,
    });
  });

  it.each(['AGUARDANDO_VALIDACAO', 'EM_ANALISE', 'NEGADA', 'APROVADA'] as const)(
    'conta %s também entra, e a tela inicial só abre para a aprovada (AUT-06)',
    async (status) => {
      const u4 = await buildU4();
      await u4.addAccount({ status });
      const tokens = await signedIn(u4);
      const home = await request(u4.app).get('/v1/home').set(bearer(tokens.accessToken));
      if (status === 'APROVADA') {
        expect(home.status).toBe(200);
        expect(home.body).toEqual({ firstName: 'Ana' });
      } else {
        expect(home.status).toBe(403);
        expect(home.body.code).toBe('ACCOUNT_NOT_APPROVED');
        expect(JSON.stringify(home.body)).not.toContain('Ana');
      }
    },
  );

  it('a tela inicial exige JWT válido e usa a conta do token', async () => {
    const u4 = await buildU4();
    await u4.addAccount({ cpf: CPF_A, fullName: 'Ana Souza' });
    await u4.addAccount({ cpf: CPF_B, fullName: 'Bruno Lima', status: 'NEGADA' });
    await request(u4.app).get('/v1/home').expect(401);
    await request(u4.app)
      .get('/v1/home')
      .set(bearer('x'.repeat(40)))
      .expect(401);
    const tokens = await signedIn(u4, CPF_A);
    const res = await request(u4.app)
      .get('/v1/home?accountId=outra')
      .set(bearer(tokens.accessToken))
      .expect(200);
    expect(res.body.firstName).toBe('Ana');
  });

  it('senha errada: 401 INVALID_CREDENTIALS depois do piso de tempo, e o log não leva CPF nem senha', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const res = await login(u4, CPF_A, 'senha errada de teste').expect(401);
    expect(res.body.code).toBe('INVALID_CREDENTIALS');
    expect(u4.timer.slept).toEqual([600]);
    expect(u4.text()).not.toContain(CPF_A);
    expect(u4.text()).not.toContain('senha errada de teste');
    expect(u4.text()).toContain('LOGIN_FAILED');
  });

  it('CPF sem conta recebe a mesma resposta, o mesmo número de chamadas e o mesmo piso de tempo', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const known = await login(u4, CPF_A, 'senha errada de teste');
    const unknown = await login(u4, CPF_UNKNOWN, 'senha errada de teste');
    expect(unknown.status).toBe(known.status);
    const strip = (body: Record<string, unknown>) => ({ ...body, instance: undefined });
    expect(strip(unknown.body)).toEqual(strip(known.body));
    expect(
      Object.keys(unknown.headers)
        .filter((h) => h !== 'x-correlation-id' && h !== 'date')
        .sort(),
    ).toEqual(
      Object.keys(known.headers)
        .filter((h) => h !== 'x-correlation-id' && h !== 'date')
        .sort(),
    );
    expect(u4.authenticate).toHaveBeenCalledTimes(2);
    expect(u4.timer.slept).toEqual([600, 600]);
    // O nome usado para CPF sem conta é novo a cada chamada e nunca é o de uma conta.
    await login(u4, CPF_UNKNOWN, 'outra senha');
    const names = u4.authenticate.mock.calls.map(([name]) => name);
    expect(new Set(names).size).toBe(3);
  });

  it('o piso não atrasa quem já passou dele nem o login correto', async () => {
    const u4 = await buildU4({ failureMinMs: 0 });
    await u4.addAccount();
    await login(u4, CPF_A, 'senha errada de teste').expect(401);
    await login(u4, CPF_A, PASSWORD).expect(200);
    expect(u4.timer.slept).toEqual([]);
  });

  it.each([
    ['CPF inválido', { cpf: '11111111111', password: 'x' }],
    ['CPF ausente', { password: 'x' }],
    ['senha ausente', { cpf: CPF_A }],
    ['senha vazia', { cpf: CPF_A, password: '' }],
    ['senha acima de 128 caracteres', { cpf: CPF_A, password: 'a'.repeat(129) }],
    ['campo extra', { cpf: CPF_A, password: 'x', admin: true }],
    ['senha que não é texto', { cpf: CPF_A, password: 123 }],
  ])('corpo inválido (%s): 400 sem chamar o provedor', async (_name, body) => {
    const u4 = await buildU4();
    await u4.addAccount();
    const res = await request(u4.app).post('/v1/auth/sessions').send(body).expect(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(u4.authenticate).not.toHaveBeenCalled();
  });

  it('aceita o CPF com máscara e o normaliza', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    await login(u4, '529.982.247-25', PASSWORD).expect(200);
  });

  it('limite por IP: o login estoura em 429 RATE_LIMITED, e os CPFs distintos também', async () => {
    const u4 = await buildU4({ limits: { loginPerIpMinute: 2, loginCpfDistinctPerIpHour: 2 } });
    await u4.addAccount();
    await login(u4, CPF_A, 'errada').expect(401);
    await login(u4, CPF_A, 'errada').expect(401);
    const third = await login(u4, CPF_A, 'errada').expect(429);
    expect(third.body.code).toBe('RATE_LIMITED');
    expect(third.body.retryAt).toBeDefined();
    const distinct = await buildU4({ limits: { loginCpfDistinctPerIpHour: 2 } });
    await login(distinct, CPF_A, 'x').expect(401);
    await login(distinct, CPF_B, 'x').expect(401);
    const refused = await login(distinct, CPF_UNKNOWN, 'x').expect(429);
    expect(refused.body.code).toBe('RATE_LIMITED');
  });

  it('o registro do login correto leva a conta e o prefixo da chave, e não leva senha nem tokens', async () => {
    const u4 = await buildU4();
    const account = await u4.addAccount();
    const tokens = await signedIn(u4);
    const entry = u4.lines.find((line) => line.code === 'LOGIN_OK');
    expect(entry).toMatchObject({ accountId: account.id });
    expect(String(entry?.subject)).toMatch(/^[0-9a-f]{8}$/);
    expect(u4.text()).not.toContain(tokens.accessToken);
    expect(u4.text()).not.toContain(tokens.refreshToken);
    expect(u4.text()).not.toContain(PASSWORD);
  });
});

describe('AUT-05: bloqueio progressivo', () => {
  it('três senhas erradas bloqueiam por 15 minutos e o login fica recusado sem chegar ao provedor', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    await lockOnce(u4);
    const calls = u4.authenticate.mock.calls.length;
    const locked = await login(u4, CPF_A, PASSWORD).expect(429);
    expect(locked.body.code).toBe('LOGIN_LOCKED');
    expect(locked.body.retryAt).toBe(new Date(u4.clock.now().getTime() + 15 * MIN).toISOString());
    expect(u4.authenticate.mock.calls.length).toBe(calls);
    expect(u4.lockoutOf(CPF_A)).toMatchObject({ level: 1, consecutiveFailures: 0 });
  });

  it('desbloqueia sozinho e o login correto zera falhas e nível', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    await lockOnce(u4);
    u4.clock.advance(15 * MIN);
    await login(u4, CPF_A, PASSWORD).expect(200);
    expect(u4.lockoutOf(CPF_A)).toBeUndefined();
    await lockOnce(u4);
    expect(u4.lockoutOf(CPF_A)?.level).toBe(1);
  });

  it('o nível sobe a cada novo bloqueio: 15 min, 30 min e 1 h', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const expected = [15, 30, 60];
    for (const minutes of expected) {
      await lockOnce(u4);
      const locked = await login(u4, CPF_A, 'qualquer').expect(429);
      expect(new Date(locked.body.retryAt).getTime() - u4.clock.now().getTime()).toBe(minutes * MIN);
      u4.clock.advance(minutes * MIN);
    }
  });

  it('CPF sem conta bloqueia igual, com a mesma resposta', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    await lockOnce(u4, CPF_UNKNOWN);
    await lockOnce(u4, CPF_A);
    const unknown = await login(u4, CPF_UNKNOWN, 'x').expect(429);
    const known = await login(u4, CPF_A, 'x').expect(429);
    expect({ ...unknown.body, instance: undefined }).toEqual({ ...known.body, instance: undefined });
  });

  it('dois erros e o acerto na terceira tentativa não bloqueiam', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    await login(u4, CPF_A, 'errada').expect(401);
    await login(u4, CPF_A, 'errada').expect(401);
    await login(u4, CPF_A, PASSWORD).expect(200);
    expect(u4.lockoutOf(CPF_A)).toBeUndefined();
  });

  it('o nível volta a zero depois de 24 h do fim do bloqueio', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    await lockOnce(u4);
    u4.clock.advance(15 * MIN + DAY);
    await login(u4, CPF_A, 'errada').expect(401);
    expect(u4.lockoutOf(CPF_A)).toMatchObject({ level: 0, consecutiveFailures: 1 });
  });

  it('10 tentativas paralelas com senha errada fazem no máximo 3 chamadas ao provedor', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const results = await Promise.all(Array.from({ length: 10 }, () => login(u4, CPF_A, 'errada')));
    expect(results.filter((r) => r.status === 401)).toHaveLength(3);
    expect(results.filter((r) => r.status === 429)).toHaveLength(7);
    expect(u4.authenticate).toHaveBeenCalledTimes(3);
    expect(u4.lockoutOf(CPF_A)?.level).toBe(1);
  });

  it('provedor indisponível: 503, a reserva é devolvida e ninguém é bloqueado', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    u4.authenticate.mockRejectedValue(new IdentityUnavailableError());
    for (let i = 0; i < 5; i += 1) {
      const res = await login(u4, CPF_A, 'qualquer').expect(503);
      expect(res.body.code).toBe('PROVIDER_UNAVAILABLE');
    }
    expect(u4.lockoutOf(CPF_A)).toMatchObject({ level: 0, consecutiveFailures: 0 });
    u4.authenticate.mockRestore();
    await login(u4, CPF_A, PASSWORD).expect(200);
  });

  it('o bloqueio não derruba a sessão aberta: a renovação e o uso do token continuam', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const tokens = await signedIn(u4);
    await lockOnce(u4);
    await login(u4, CPF_A, PASSWORD).expect(429);
    await request(u4.app).get('/v1/home').set(bearer(tokens.accessToken)).expect(200);
    await refresh(u4, tokens.refreshToken).expect(200);
  });

  it('o registro do bloqueio é amostrado e não leva CPF', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    await lockOnce(u4);
    for (let i = 0; i < 5; i += 1) await login(u4, CPF_A, PASSWORD).expect(429);
    expect(u4.lines.filter((line) => line.code === 'LOGIN_LOCKED')).toHaveLength(1);
    expect(u4.text()).not.toContain(CPF_A);
  });
});

describe('AUT-02: renovação da sessão', () => {
  it('renova com um novo par e o novo access token funciona', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const first = await signedIn(u4);
    u4.clock.advance(20 * MIN);
    const res = await refresh(u4, first.refreshToken).expect(200);
    expect(res.body.refreshToken).not.toBe(first.refreshToken);
    await request(u4.app).get('/v1/home').set(bearer(res.body.accessToken)).expect(200);
    const rows = u4.families.rowsOfFamily(u4.families.rows.get(tokenHash(first.refreshToken))!.familyId);
    expect(rows).toHaveLength(2);
    expect(u4.families.rows.get(tokenHash(first.refreshToken))?.replacedAt).not.toBeNull();
  });

  it('o access token expirado é recusado e o refresh token vencido (7 dias) também', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const tokens = await signedIn(u4);
    u4.clock.advance(20 * MIN);
    await request(u4.app).get('/v1/home').set(bearer(tokens.accessToken)).expect(401);
    u4.clock.advance(7 * DAY);
    const res = await refresh(u4, tokens.refreshToken).expect(401);
    expect(res.body.code).toBe('INVALID_REFRESH_TOKEN');
  });

  it('reuso depois da tolerância recusa e revoga a família inteira, com alarme', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const first = await signedIn(u4);
    const second = (await refresh(u4, first.refreshToken).expect(200)).body;
    u4.clock.advance(13_000);
    const reused = await refresh(u4, first.refreshToken).expect(401);
    expect(reused.body.code).toBe('INVALID_REFRESH_TOKEN');
    const afterwards = await refresh(u4, second.refreshToken).expect(401);
    expect(afterwards.body.code).toBe('INVALID_REFRESH_TOKEN');
    const entry = u4.lines.find((line) => line.code === 'REFRESH_REUSE_DETECTED');
    expect(entry).toBeDefined();
    expect(u4.text()).not.toContain(first.refreshToken);
    expect([...u4.families.rows.values()].every((row) => row.revokedAt)).toBe(true);
  });

  it('repetir o token dentro da tolerância devolve um par válido e não é reuso', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const first = await signedIn(u4);
    await refresh(u4, first.refreshToken).expect(200);
    u4.clock.advance(5_000);
    await refresh(u4, first.refreshToken).expect(200);
    expect(u4.lines.find((line) => line.code === 'REFRESH_REUSE_DETECTED')).toBeUndefined();
  });

  it('token anterior à U4 (sem família) renova uma vez e passa a ter família', async () => {
    const u4 = await buildU4();
    const account = await u4.addAccount();
    const legacy = await u4.identity.authenticate(account.id, PASSWORD);
    const res = await refresh(u4, legacy!.refreshToken).expect(200);
    const row = u4.families.rows.get(tokenHash(res.body.refreshToken));
    expect(row).toMatchObject({ accountId: account.id });
    expect(u4.families.rows.has(tokenHash(legacy!.refreshToken))).toBe(false);
  });

  it.each([
    ['desconhecido', 'a'.repeat(43)],
    ['muito curto', 'abc'],
  ])('refresh token %s é recusado', async (_name, token) => {
    const u4 = await buildU4();
    const res = await refresh(u4, token);
    expect([400, 401]).toContain(res.status);
    if (res.status === 401) expect(res.body.code).toBe('INVALID_REFRESH_TOKEN');
  });

  it('corpo fora do schema: 400', async () => {
    const u4 = await buildU4();
    await request(u4.app).post('/v1/auth/sessions/refresh').send({}).expect(400);
    await request(u4.app)
      .post('/v1/auth/sessions/refresh')
      .send({ refreshToken: 'a'.repeat(30), x: 1 })
      .expect(400);
  });

  it('provedor indisponível: 503 PROVIDER_UNAVAILABLE', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const tokens = await signedIn(u4);
    jest.spyOn(u4.identity, 'refresh').mockRejectedValueOnce(new IdentityUnavailableError());
    const res = await refresh(u4, tokens.refreshToken).expect(503);
    expect(res.body.code).toBe('PROVIDER_UNAVAILABLE');
  });

  it('limite por IP da renovação', async () => {
    const u4 = await buildU4({ limits: { refreshPerIpMinute: 2 } });
    await refresh(u4, 'a'.repeat(30)).expect(401);
    await refresh(u4, 'a'.repeat(30)).expect(401);
    await refresh(u4, 'a'.repeat(30)).expect(429);
  });
});

describe('AUT-03: logout', () => {
  const logout = (u4: U4, accessToken: string, refreshToken: string) =>
    request(u4.app).delete('/v1/auth/sessions/current').set(bearer(accessToken)).send({ refreshToken });

  it('revoga o refresh token e a renovação com ele passa a ser recusada', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const tokens = await signedIn(u4);
    await logout(u4, tokens.accessToken, tokens.refreshToken).expect(204);
    await refresh(u4, tokens.refreshToken).expect(401);
    expect(u4.families.rows.get(tokenHash(tokens.refreshToken))?.revokedAt).not.toBeNull();
  });

  it('o logout de um aparelho não derruba o outro', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const phone = await signedIn(u4);
    const tablet = await signedIn(u4);
    await logout(u4, phone.accessToken, phone.refreshToken).expect(204);
    await refresh(u4, tablet.refreshToken).expect(200);
  });

  it('é idempotente e responde 204 para token desconhecido', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const tokens = await signedIn(u4);
    await logout(u4, tokens.accessToken, tokens.refreshToken).expect(204);
    await logout(u4, tokens.accessToken, tokens.refreshToken).expect(204);
    await logout(u4, tokens.accessToken, 'z'.repeat(43)).expect(204);
  });

  it('não revoga o token de outra conta, mas responde igual (204)', async () => {
    const u4 = await buildU4();
    await u4.addAccount({ cpf: CPF_A });
    await u4.addAccount({ cpf: CPF_B, fullName: 'Bruno Lima' });
    const ana = await signedIn(u4, CPF_A);
    const bruno = await signedIn(u4, CPF_B);
    await logout(u4, ana.accessToken, bruno.refreshToken).expect(204);
    await refresh(u4, bruno.refreshToken).expect(200);
  });

  it('exige JWT e corpo válido', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const tokens = await signedIn(u4);
    await request(u4.app)
      .delete('/v1/auth/sessions/current')
      .send({ refreshToken: tokens.refreshToken })
      .expect(401);
    await request(u4.app)
      .delete('/v1/auth/sessions/current')
      .set(bearer(tokens.accessToken))
      .send({})
      .expect(400);
  });

  it('falha do provedor na revogação: 204 para a pessoa, métrica e a família fica revogada aqui', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const tokens = await signedIn(u4);
    jest.spyOn(u4.identity, 'revoke').mockRejectedValueOnce(new IdentityUnavailableError());
    await logout(u4, tokens.accessToken, tokens.refreshToken).expect(204);
    expect(u4.text()).toContain('LogoutRevokeFailed');
    await refresh(u4, tokens.refreshToken).expect(401);
  });
});

describe('limpeza (AuthCleanupJob)', () => {
  it('apaga bloqueios ociosos e famílias antigas ou revogadas há mais de um dia, e mantém o resto', async () => {
    const u4 = await buildU4();
    await u4.addAccount();
    const tokens = await signedIn(u4);
    await lockOnce(u4);
    await cleanAuthTables({ lockouts: u4.lockouts, families: u4.families, clock: u4.clock });
    expect(u4.lockouts.rows.size).toBe(1);
    expect(u4.families.rows.size).toBe(1);
    u4.clock.advance(15 * MIN + DAY);
    const result = await cleanAuthTables({ lockouts: u4.lockouts, families: u4.families, clock: u4.clock });
    expect(result.lockouts).toBe(1);
    expect(result.families).toBe(0);
    u4.clock.advance(7 * DAY);
    const later = await cleanAuthTables({ lockouts: u4.lockouts, families: u4.families, clock: u4.clock });
    expect(later.families).toBe(1);
    expect(tokens.refreshToken).toBeDefined();
  });
});
