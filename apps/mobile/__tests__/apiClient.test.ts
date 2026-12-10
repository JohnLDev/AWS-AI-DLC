import { createApiClient, DRAFT_TOKEN_HEADER, REFRESH_PATH } from '../src/shared/api/client';
import { ApiProblemError } from '../src/shared/api/problem';
import { messageForCode, GENERIC_ERROR_MESSAGE } from '../src/shared/errors/messages';
import { memoryStore } from '../test-utils/memoryStore';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const problem = (status: number, code: string) =>
  json(status, { type: 'about:blank', title: 't', status, detail: 'd', instance: 'urn:request:1', code });

function setup(
  handler: (url: string, init: RequestInit) => Promise<Response>,
  store = memoryStore({ session: { accessToken: 'a1', refreshToken: 'r1' } }),
) {
  const fetchImpl = jest.fn((url: string, init: RequestInit) =>
    handler(url, init),
  ) as unknown as typeof fetch;
  const onSessionExpired = jest.fn();
  const client = createApiClient({
    baseUrl: 'https://api.test',
    tokenStore: store,
    onSessionExpired,
    fetchImpl,
    generateId: () => 'id-1',
  });
  return { client, fetchImpl: fetchImpl as unknown as jest.Mock, onSessionExpired, store };
}

describe('api-client', () => {
  it('envia o access token e o ID de correlação', async () => {
    const { client, fetchImpl } = setup(async () => json(200, { ok: true }));
    await expect(client.request('/v1/accounts/me', { auth: 'session' })).resolves.toEqual({ ok: true });
    const headers = fetchImpl.mock.calls[0][1].headers;
    expect(headers.authorization).toBe('Bearer a1');
    expect(headers['x-correlation-id']).toBe('id-1');
  });

  it('envia o token do rascunho nas rotas de cadastro', async () => {
    const store = memoryStore({ draft: 'd1' });
    const { client, fetchImpl } = setup(async () => json(200, {}), store);
    await client.request('/v1/registration-drafts/current', { auth: 'draft' });
    expect(fetchImpl.mock.calls[0][1].headers[DRAFT_TOKEN_HEADER]).toBe('d1');
    expect(fetchImpl.mock.calls[0][1].headers.authorization).toBeUndefined();
  });

  it('converte problem+json em ApiProblemError com o code', async () => {
    const { client } = setup(async () => problem(429, 'RATE_LIMITED'));
    const error = await client.request('/x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiProblemError);
    expect((error as ApiProblemError).code).toBe('RATE_LIMITED');
  });

  it('resposta de erro sem problem+json vira UNEXPECTED_RESPONSE', async () => {
    const { client } = setup(async () => new Response('oops', { status: 502 }).clone() as Response);
    const error = await setup(async () => new Response('', { status: 502 }))
      .client.request('/x')
      .catch((e: unknown) => e);
    expect((error as ApiProblemError).code).toBe('UNEXPECTED_RESPONSE');
    expect(client).toBeDefined();
  });

  it('401: renova uma vez e repete a chamada com o novo token', async () => {
    const { client, fetchImpl, store } = setup(async (url, init) => {
      if (url.endsWith(REFRESH_PATH)) return json(200, { accessToken: 'a2', refreshToken: 'r2' });
      const auth = (init.headers as Record<string, string>).authorization;
      return auth === 'Bearer a2' ? json(200, { ok: true }) : problem(401, 'UNAUTHORIZED');
    });
    await expect(client.request('/v1/accounts/me', { auth: 'session' })).resolves.toEqual({ ok: true });
    expect(store.session).toEqual({ accessToken: 'a2', refreshToken: 'r2' });
    expect(fetchImpl.mock.calls.filter(([url]) => String(url).endsWith(REFRESH_PATH))).toHaveLength(1);
  });

  it('chamadas simultâneas com 401 compartilham uma única renovação', async () => {
    let refreshes = 0;
    const { client } = setup(async (url, init) => {
      if (url.endsWith(REFRESH_PATH)) {
        refreshes += 1;
        await new Promise((r) => setTimeout(r, 10));
        return json(200, { accessToken: 'a2', refreshToken: 'r2' });
      }
      const auth = (init.headers as Record<string, string>).authorization;
      return auth === 'Bearer a2' ? json(200, { ok: true }) : problem(401, 'UNAUTHORIZED');
    });
    const results = await Promise.all(
      [1, 2, 3].map(() => client.request('/v1/accounts/me', { auth: 'session' })),
    );
    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(refreshes).toBe(1);
  });

  it('renovação falhou: apaga os tokens e avisa para ir ao login', async () => {
    const { client, store, onSessionExpired } = setup(async (url) =>
      url.endsWith(REFRESH_PATH) ? problem(401, 'INVALID_REFRESH') : problem(401, 'UNAUTHORIZED'),
    );
    await expect(client.request('/v1/accounts/me', { auth: 'session' })).rejects.toBeInstanceOf(
      ApiProblemError,
    );
    expect(store.session).toBeNull();
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });

  it('não tenta renovar no login', async () => {
    const { client, fetchImpl } = setup(async () => problem(401, 'INVALID_CREDENTIALS'));
    await expect(
      client.request('/v1/auth/sessions', { method: 'POST', auth: 'session' }),
    ).rejects.toBeInstanceOf(ApiProblemError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('timeout vira TimeoutError', async () => {
    const fetchImpl = jest.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) =>
          init.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        ),
    ) as unknown as typeof fetch;
    const client = createApiClient({
      baseUrl: 'x',
      tokenStore: memoryStore(),
      onSessionExpired: jest.fn(),
      fetchImpl,
      timeoutMs: 10,
    });
    await expect(client.request('/slow')).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  it('falha de rede vira NetworkError', async () => {
    const fetchImpl = jest.fn(async () => {
      throw new TypeError('Network request failed');
    }) as unknown as typeof fetch;
    const client = createApiClient({
      baseUrl: 'x',
      tokenStore: memoryStore(),
      onSessionExpired: jest.fn(),
      fetchImpl,
    });
    await expect(client.request('/x')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });
});

describe('mensagens por code', () => {
  it('usa a mensagem do code ou a genérica', () => {
    expect(messageForCode('RATE_LIMITED')).toMatch(/Muitas tentativas/);
    expect(messageForCode('DESCONHECIDO')).toBe(GENERIC_ERROR_MESSAGE);
    expect(messageForCode(undefined)).toBe(GENERIC_ERROR_MESSAGE);
  });
});
