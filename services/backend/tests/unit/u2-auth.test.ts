import express from 'express';
import request from 'supertest';
import { SignJWT, generateKeyPair, createLocalJWKSet, exportJWK } from 'jose';
import {
  MockIdentityProvider,
  MOCK_CLIENT_ID,
  MOCK_ISSUER,
} from '../../src/modules/auth/adapters/external/mock-identity-provider';
import { CognitoIdentityProvider } from '../../src/modules/auth/adapters/external/cognito-identity-provider';
import {
  PwnedPasswordsChecker,
  disabledBreachChecker,
} from '../../src/modules/auth/adapters/external/pwned-passwords';
import { jwtAuthenticator } from '../../src/modules/auth/adapters/http/authenticators';
import {
  IdentityPasswordRejectedError,
  IdentityUnavailableError,
  InvalidTokenError,
} from '../../src/modules/auth/domain/identity';
import { pwnedRange, rangeContainsSuffix } from '../../src/modules/auth/domain/pwned';
import { createPolicy } from '../../src/platform/resilience/policies';
import { createHttpApp } from '../../src/platform/http/app';
import { clientIpMiddleware, limitKeyForIp, parseViewerAddress } from '../../src/platform/http/client-ip';
import {
  createPhoneCodeSender,
  SimulatedPhoneCodeSender,
} from '../../src/modules/registration/adapters/external/phone-code-sender';
import { memoryLogger } from '../helpers';

describe('MockIdentityProvider (R-AUT-03)', () => {
  it('cria, autentica e emite JWT RS256 de 15 minutos', async () => {
    const idp = await MockIdentityProvider.create();
    await idp.createUser('acc-1', 'senha muito boa');
    await expect(idp.createUser('acc-1', 'x')).rejects.toThrow();
    expect(await idp.authenticate('acc-1', 'senha errada')).toBeNull();
    expect(await idp.authenticate('nope', 'senha muito boa')).toBeNull();
    const tokens = (await idp.authenticate('acc-1', 'senha muito boa'))!;
    expect(tokens.accessExpiresIn).toBe(900);
    const header = JSON.parse(Buffer.from(tokens.accessToken.split('.')[0]!, 'base64url').toString());
    expect(header.alg).toBe('RS256');
    await expect(idp.verifyAccessToken(tokens.accessToken)).resolves.toMatchObject({ accountId: 'acc-1' });
    await idp.deleteUser('acc-1');
    await idp.deleteUser('acc-1');
    expect(idp.hasUser('acc-1')).toBe(false);
  });

  it('recusa token vencido (com 30 s de tolerância), de outra chave, sem assinatura e de outro uso', async () => {
    let now = Date.parse('2026-12-10T12:00:00Z');
    const idp = await MockIdentityProvider.create(() => now);
    await idp.createUser('acc-1', 'senha muito boa');
    const { accessToken } = (await idp.authenticate('acc-1', 'senha muito boa'))!;
    now += 15 * 60_000 + 20_000;
    await expect(idp.verifyAccessToken(accessToken)).resolves.toBeTruthy();
    now += 20_000;
    await expect(idp.verifyAccessToken(accessToken)).rejects.toBeInstanceOf(InvalidTokenError);

    const other = await generateKeyPair('RS256');
    const forged = await new SignJWT({ token_use: 'access', client_id: MOCK_CLIENT_ID })
      .setProtectedHeader({ alg: 'RS256' })
      .setSubject('acc-1')
      .setIssuer(MOCK_ISSUER)
      .setExpirationTime('1h')
      .sign(other.privateKey);
    const fresh = await MockIdentityProvider.create();
    await expect(fresh.verifyAccessToken(forged)).rejects.toBeInstanceOf(InvalidTokenError);
    const unsigned = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from('{"sub":"acc-1"}').toString('base64url')}.`;
    await expect(fresh.verifyAccessToken(unsigned)).rejects.toBeInstanceOf(InvalidTokenError);
    await fresh.createUser('u', 'senha muito boa');
    const idToken = await new SignJWT({ token_use: 'id', client_id: MOCK_CLIENT_ID })
      .setProtectedHeader({ alg: 'RS256' })
      .setSubject('u')
      .setIssuer(MOCK_ISSUER)
      .setExpirationTime('1h')
      .sign(other.privateKey);
    await expect(fresh.verifyAccessToken(idToken)).rejects.toBeInstanceOf(InvalidTokenError);
  });
});

describe('jwtAuthenticator (R-AUT-01)', () => {
  async function app() {
    const idp = await MockIdentityProvider.create();
    await idp.createUser('acc-9', 'senha muito boa');
    const { logger } = memoryLogger();
    const http = createHttpApp({
      logger,
      authenticators: { jwt: jwtAuthenticator(idp) },
      routes: [
        {
          method: 'get',
          path: '/me',
          access: { kind: 'authenticated', authenticator: 'jwt' },
          handler: (_q, res) => void res.json({ accountId: res.locals.accountId }),
        },
      ],
    });
    return { http, idp };
  }

  it('define a conta a partir do token e recusa token ausente ou inválido', async () => {
    const { http, idp } = await app();
    const { accessToken } = (await idp.authenticate('acc-9', 'senha muito boa'))!;
    expect((await request(http).get('/me').set('authorization', `Bearer ${accessToken}`)).body).toEqual({
      accountId: 'acc-9',
    });
    expect((await request(http).get('/me')).status).toBe(401);
    expect(
      (await request(http).get('/me').set('authorization', 'Bearer abc.def.ghijklmnopqrstuv')).body.code,
    ).toBe('UNAUTHORIZED');
    expect((await request(http).get('/me').set('authorization', `Basic ${accessToken}`)).status).toBe(401);
  });
});

describe('CognitoIdentityProvider', () => {
  const settings = { userPoolId: 'us-east-1_ABC', clientId: 'client-1', region: 'us-east-1' };
  const fastPolicy = () => createPolicy({ timeoutMs: 1_000, retries: 2, initialBackoffMs: 1 });
  const err = (name: string, status?: number) =>
    Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } });

  it('cria sem mensagem do Cognito e define a senha permanente', async () => {
    const send = jest.fn().mockResolvedValue({});
    await new CognitoIdentityProvider(
      settings,
      { send } as never,
      fastPolicy(),
      (() => undefined) as never,
    ).createUser('acc-1', 'senha muito boa');
    expect(send.mock.calls.map(([c]) => [c.constructor.name, c.input])).toEqual([
      [
        'AdminCreateUserCommand',
        { UserPoolId: 'us-east-1_ABC', Username: 'acc-1', MessageAction: 'SUPPRESS' },
      ],
      [
        'AdminSetUserPasswordCommand',
        { UserPoolId: 'us-east-1_ABC', Username: 'acc-1', Password: 'senha muito boa', Permanent: true },
      ],
    ]);
  });

  it('mapeia senha recusada, usuário inexistente e credenciais inválidas', async () => {
    const send = jest.fn();
    const idp = new CognitoIdentityProvider(
      settings,
      { send } as never,
      fastPolicy(),
      (() => undefined) as never,
    );
    send.mockResolvedValueOnce({}).mockRejectedValueOnce(err('InvalidPasswordException', 400));
    await expect(idp.createUser('a', 'x')).rejects.toBeInstanceOf(IdentityPasswordRejectedError);
    send.mockRejectedValueOnce(err('UserNotFoundException', 400));
    await expect(idp.deleteUser('a')).resolves.toBeUndefined();
    send.mockRejectedValueOnce(err('NotAuthorizedException', 400));
    await expect(idp.authenticate('a', 'x')).resolves.toBeNull();
    send.mockResolvedValueOnce({
      AuthenticationResult: { AccessToken: 'at', RefreshToken: 'rt', ExpiresIn: 900 },
    });
    await expect(idp.authenticate('a', 'x')).resolves.toEqual({
      accessToken: 'at',
      refreshToken: 'rt',
      accessExpiresIn: 900,
    });
    send.mockResolvedValueOnce({});
    await expect(idp.authenticate('a', 'x')).resolves.toBeNull();
  });

  it('repete erros temporários e, se persistirem, informa indisponibilidade', async () => {
    const send = jest
      .fn()
      .mockRejectedValueOnce(err('TooManyRequestsException', 429))
      .mockResolvedValueOnce({});
    const idp = new CognitoIdentityProvider(
      settings,
      { send } as never,
      fastPolicy(),
      (() => undefined) as never,
    );
    await expect(idp.deleteUser('a')).resolves.toBeUndefined();
    send.mockReset().mockRejectedValue(err('InternalErrorException', 500));
    await expect(idp.deleteUser('a')).rejects.toBeInstanceOf(IdentityUnavailableError);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('valida o JWT do Cognito: emissor, client_id e token_use', async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
    const idp = new CognitoIdentityProvider(
      settings,
      { send: jest.fn() } as never,
      fastPolicy(),
      createLocalJWKSet({ keys: [jwk] }),
    );
    const issuer = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_ABC';
    const sign = (claims: Record<string, unknown>, iss = issuer) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setSubject('acc-1')
        .setIssuer(iss)
        .setExpirationTime('15m')
        .sign(privateKey);
    await expect(
      idp.verifyAccessToken(await sign({ token_use: 'access', client_id: 'client-1' })),
    ).resolves.toMatchObject({ accountId: 'acc-1' });
    await expect(
      idp.verifyAccessToken(await sign({ token_use: 'id', client_id: 'client-1' })),
    ).rejects.toBeInstanceOf(InvalidTokenError);
    await expect(
      idp.verifyAccessToken(await sign({ token_use: 'access', client_id: 'other' })),
    ).rejects.toBeInstanceOf(InvalidTokenError);
    await expect(
      idp.verifyAccessToken(await sign({ token_use: 'access', client_id: 'client-1' }, 'https://evil')),
    ).rejects.toBeInstanceOf(InvalidTokenError);
  });
});

describe('Pwned Passwords (R-PWD-04)', () => {
  it('envia só o prefixo de 5 caracteres e detecta o sufixo, ignorando o enchimento', async () => {
    const { prefix, suffix } = pwnedRange('password');
    expect(prefix).toBe('5BAA6');
    const fetchImpl = jest.fn(
      async () => new Response(`0000000000000000000000000000000000A:0\r\n${suffix}:3730471\r\n`),
    );
    const checker = new PwnedPasswordsChecker(fetchImpl as never);
    await expect(checker.check('password')).resolves.toEqual({ result: 'BREACHED' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.pwnedpasswords.com/range/5BAA6');
    expect(init.headers).toMatchObject({ 'Add-Padding': 'true' });
    expect(JSON.stringify(fetchImpl.mock.calls)).not.toContain('password"');
    expect(rangeContainsSuffix(`${suffix}:0`, suffix)).toBe(false);
  });

  it('senha não encontrada, erro HTTP, timeout e circuit breaker aberto depois de 5 falhas', async () => {
    await expect(
      new PwnedPasswordsChecker((async () => new Response('ABC:1')) as never).check('x'),
    ).resolves.toEqual({ result: 'CLEAR' });
    const failing = new PwnedPasswordsChecker((async () => new Response('', { status: 503 })) as never);
    for (let i = 0; i < 5; i += 1)
      await expect(failing.check('x')).resolves.toEqual({ result: 'SKIPPED', reason: 'HTTP_ERROR' });
    await expect(failing.check('x')).resolves.toEqual({ result: 'SKIPPED', reason: 'CIRCUIT_OPEN' });
    await expect(disabledBreachChecker.check('x')).resolves.toEqual({
      result: 'SKIPPED',
      reason: 'DISABLED',
    });
  });

  it('timeout de 2 s', async () => {
    jest.useFakeTimers();
    const slow = new PwnedPasswordsChecker(
      ((_: string, init: RequestInit) =>
        new Promise((_r, reject) =>
          init.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        )) as never,
    );
    const pending = slow.check('x');
    await jest.advanceTimersByTimeAsync(2_001);
    await expect(pending).resolves.toEqual({ result: 'SKIPPED', reason: 'TIMEOUT' });
    jest.useRealTimers();
  });
});

describe('IP do cliente (NFR Design U2, seção 1)', () => {
  it('lê o CloudFront-Viewer-Address e reduz IPv6 a /64', () => {
    expect(parseViewerAddress('203.0.113.9:443')).toBe('203.0.113.9');
    expect(parseViewerAddress('2001:db8:1:2:3:4:5:6:51234')).toBe('2001:db8:1:2:3:4:5:6');
    expect(parseViewerAddress('lixo')).toBeNull();
    expect(parseViewerAddress('1.2.3.4:abc')).toBeNull();
    expect(parseViewerAddress(undefined)).toBeNull();
    expect(limitKeyForIp('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64');
    expect(limitKeyForIp('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(limitKeyForIp('::ffff:198.51.100.4')).toBe('198.51.100.4');
    expect(limitKeyForIp('nope')).toBeNull();
  });

  it('em modo cloudfront, cabeçalho ausente recusa a requisição (falha fechada)', async () => {
    const { logger } = memoryLogger();
    const http = createHttpApp({
      logger,
      middlewares: [clientIpMiddleware('cloudfront')],
      routes: [
        {
          method: 'get',
          path: '/ip',
          access: { kind: 'public', reason: 'test' },
          handler: (_q, res) => void res.json({ ip: res.locals.clientIp }),
        },
      ],
    });
    expect((await request(http).get('/ip').set('cloudfront-viewer-address', '203.0.113.9:443')).body).toEqual(
      { ip: '203.0.113.9' },
    );
    const refused = await request(http).get('/ip').set('x-forwarded-for', '1.1.1.1');
    expect([refused.status, refused.body.fields[0].code]).toEqual([400, 'INVALID_CLIENT_ADDRESS']);
    const viaSocket = express()
      .use(clientIpMiddleware('socket'))
      .get('/ip', (_q, res) => void res.json({ ip: res.locals.clientIp }));
    expect((await request(viaSocket).get('/ip')).body.ip).toMatch(/^(127\.0\.0\.1|::1\/64|0:0:0:0::\/64)$/);
  });
});

describe('envio do código (R-PHN-08, R-PHN-09)', () => {
  it('simulado não registra o código; o real recusa iniciar', async () => {
    const { logger, text } = memoryLogger();
    await createPhoneCodeSender(true, logger).send('+5511912345678', '000000');
    expect(text()).not.toContain('000000');
    expect(createPhoneCodeSender(true, logger)).toBeInstanceOf(SimulatedPhoneCodeSender);
    expect(() => createPhoneCodeSender(false, logger)).toThrow('FLAG_PHONE_CODE_SIMULATED');
  });
});
