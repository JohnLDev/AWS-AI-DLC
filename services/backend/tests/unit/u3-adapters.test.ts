import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DiditKycProvider } from '../../src/modules/kyc/adapters/external/didit-provider';
import { MockKycProvider } from '../../src/modules/kyc/adapters/external/mock-provider';
import {
  ProviderAuthError,
  ProviderCircuitOpenError,
  ProviderUnavailableError,
  ProviderUnexpectedResponseError,
} from '../../src/modules/kyc/domain/provider-errors';
import { ExpoPushSender } from '../../src/modules/notification/adapters/external/expo-push-sender';
import { MockPushSender } from '../../src/modules/notification/adapters/external/mock-push-sender';
import {
  PushCircuitOpenError,
  PushDeliveryError,
  PushUnavailableError,
} from '../../src/modules/notification/domain/push-errors';
import { PUSH_MESSAGE } from '../../src/modules/notification/domain/push';
import { memoryLogger } from '../helpers';

interface Seen {
  method?: string;
  url?: string;
  headers: IncomingMessage['headers'];
  body: string;
}

type Handler = (req: IncomingMessage, res: ServerResponse, seen: Seen) => void;

/** Servidor HTTP falso que registra o que recebeu e responde como o teste mandar. */
class FakeServer {
  readonly seen: Seen[] = [];
  private server!: Server;
  handler: Handler = (_req, res) => res.writeHead(200).end('{}');
  baseUrl = '';

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const seen: Seen = {
          method: req.method,
          url: req.url,
          headers: req.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        };
        this.seen.push(seen);
        this.handler(req, res, seen);
      });
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.baseUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  first(): Seen {
    const seen = this.seen[0];
    if (!seen) throw new Error('the fake server received no request');
    return seen;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  reply(status: number, body: unknown, headers: Record<string, string> = {}): void {
    this.handler = (_req, res) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
  }
}

const API_KEY = 'api-key-secret-value-123456';

describe('DiditKycProvider contra um servidor falso (LC-U3-05)', () => {
  const server = new FakeServer();
  beforeAll(() => server.start());
  afterAll(() => server.stop());
  beforeEach(() => {
    server.seen.length = 0;
  });

  const provider = (over: Partial<ConstructorParameters<typeof DiditKycProvider>[0]> = {}) =>
    new DiditKycProvider({
      baseUrl: server.baseUrl,
      apiKey: API_KEY,
      workflowId: 'wf-1',
      timeoutMs: 300,
      readRetries: 2,
      ...over,
    });

  it('cria a sessão com o workflow, o vendor_data e a chave só no cabeçalho', async () => {
    server.reply(201, { session_id: 'sess-1', session_token: 'tok-1', url: 'https://x' });
    const created = await provider().createSession({ accountId: 'acc-1' });
    expect(created).toEqual({ providerSessionId: 'sess-1', sessionToken: 'tok-1', provider: 'didit' });
    const request = server.first();
    expect(request.method).toBe('POST');
    expect(request.url).toBe('/v3/session/');
    expect(request.headers['x-api-key']).toBe(API_KEY);
    expect(JSON.parse(request.body)).toEqual({ workflow_id: 'wf-1', vendor_data: 'acc-1' });
    expect(request.body).not.toContain(API_KEY);
  });

  it('lê a decisão e traduz o status', async () => {
    server.reply(200, { status: 'In Review', session_id: 'sess/1' });
    const decision = await provider().getDecision({ providerSessionId: 'sess/1', sdkFinished: true });
    expect(decision).toEqual({
      outcome: { kind: 'DECISION', decision: 'IN_REVIEW' },
      providerStatus: 'In Review',
    });
    expect(server.first().method).toBe('GET');
    expect(server.first().url).toBe('/v3/session/sess%2F1/decision/');
  });

  it('repete a leitura em 5xx e a criação não repete', async () => {
    let calls = 0;
    server.handler = (_req, res) => {
      calls += 1;
      if (calls < 3) return void res.writeHead(503).end();
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'Approved' }));
    };
    await expect(
      provider().getDecision({ providerSessionId: 's', sdkFinished: true }),
    ).resolves.toMatchObject({
      providerStatus: 'Approved',
    });
    expect(calls).toBe(3);
    calls = 0;
    server.handler = (_req, res) => {
      calls += 1;
      res.writeHead(503).end();
    };
    await expect(provider().createSession({ accountId: 'a' })).rejects.toBeInstanceOf(
      ProviderUnavailableError,
    );
    expect(calls).toBe(1);
  });

  it.each([401, 402, 403])('HTTP %s vira ProviderAuthError e não repete', async (status) => {
    server.reply(status, { detail: 'nope' });
    await expect(provider().getDecision({ providerSessionId: 's', sdkFinished: true })).rejects.toMatchObject(
      {
        name: 'ProviderAuthError',
        status,
      },
    );
    expect(server.seen).toHaveLength(1);
  });

  it('HTTP 429 vira indisponibilidade com o Retry-After', async () => {
    server.reply(429, {}, { 'retry-after': '17' });
    const error = await provider({ readRetries: 0 })
      .getDecision({ providerSessionId: 's', sdkFinished: true })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderUnavailableError);
    expect((error as ProviderUnavailableError).retryAfterSeconds).toBe(17);
  });

  it('Retry-After inválido é ignorado', async () => {
    server.reply(429, {}, { 'retry-after': 'amanhã' });
    const error = await provider({ readRetries: 0 })
      .getDecision({ providerSessionId: 's', sdkFinished: true })
      .catch((e: unknown) => e);
    expect((error as ProviderUnavailableError).retryAfterSeconds).toBeUndefined();
  });

  it('o timeout vira indisponibilidade', async () => {
    server.handler = () => undefined;
    await expect(
      provider({ timeoutMs: 50, readRetries: 0 }).getDecision({ providerSessionId: 's', sdkFinished: true }),
    ).rejects.toBeInstanceOf(ProviderUnavailableError);
  });

  it('erro de rede vira indisponibilidade', async () => {
    const failing = jest.fn().mockRejectedValue(new TypeError('fetch failed'));
    await expect(
      provider({ fetchImpl: failing, readRetries: 0 }).getDecision({
        providerSessionId: 's',
        sdkFinished: true,
      }),
    ).rejects.toBeInstanceOf(ProviderUnavailableError);
  });

  it.each([
    ['sem session_id', 201, { session_token: 't' }],
    ['sem session_token', 201, { session_id: 's' }],
    ['corpo que não é objeto', 201, '"texto"'],
  ])('criação %s é resposta inesperada', async (_name, status, body) => {
    server.reply(status, body);
    await expect(provider().createSession({ accountId: 'a' })).rejects.toBeInstanceOf(
      ProviderUnexpectedResponseError,
    );
  });

  it('decisão sem status, corpo que não é JSON e 4xx são respostas inesperadas', async () => {
    server.reply(200, {});
    await expect(
      provider().getDecision({ providerSessionId: 's', sdkFinished: true }),
    ).rejects.toBeInstanceOf(ProviderUnexpectedResponseError);
    server.reply(200, '<html>');
    await expect(
      provider().getDecision({ providerSessionId: 's', sdkFinished: true }),
    ).rejects.toBeInstanceOf(ProviderUnexpectedResponseError);
    server.reply(404, {});
    await expect(
      provider().getDecision({ providerSessionId: 's', sdkFinished: true }),
    ).rejects.toBeInstanceOf(ProviderUnexpectedResponseError);
  });

  it('o breaker abre depois de falhas seguidas e credencial recusada não conta', async () => {
    const guarded = provider({ breakerThreshold: 2, halfOpenAfterMs: 60_000, readRetries: 0 });
    server.reply(401, {});
    for (let i = 0; i < 4; i += 1) {
      await expect(guarded.getDecision({ providerSessionId: 's', sdkFinished: true })).rejects.toBeInstanceOf(
        ProviderAuthError,
      );
    }
    server.reply(503, {});
    await expect(guarded.getDecision({ providerSessionId: 's', sdkFinished: true })).rejects.toBeInstanceOf(
      ProviderUnavailableError,
    );
    await expect(guarded.getDecision({ providerSessionId: 's', sdkFinished: true })).rejects.toBeInstanceOf(
      ProviderUnavailableError,
    );
    const before = server.seen.length;
    await expect(guarded.getDecision({ providerSessionId: 's', sdkFinished: true })).rejects.toBeInstanceOf(
      ProviderCircuitOpenError,
    );
    expect(server.seen.length).toBe(before);
  });

  it('a chave de API não aparece nas mensagens de erro', async () => {
    server.reply(401, { detail: API_KEY });
    const error: unknown = await provider()
      .createSession({ accountId: 'a' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(`${(error as Error).name} ${(error as Error).message}`).not.toContain(API_KEY);
  });
});

describe('MockKycProvider (LC-U3-06)', () => {
  it('cria uma sessão falsa e só decide depois do aviso do SDK', async () => {
    const mock = new MockKycProvider(() => 'id');
    await expect(mock.createSession()).resolves.toEqual({
      providerSessionId: 'mock-id',
      sessionToken: 'mock-token-id',
      provider: 'mock',
    });
    await expect(
      mock.getDecision({ providerSessionId: 'mock-id', sdkFinished: false }),
    ).resolves.toMatchObject({
      outcome: { kind: 'PENDING' },
    });
    await expect(
      mock.getDecision({ providerSessionId: 'mock-id', sdkFinished: true }),
    ).resolves.toMatchObject({
      outcome: { kind: 'DECISION' },
    });
  });
});

describe('ExpoPushSender contra um servidor falso (LC-U3-08)', () => {
  const server = new FakeServer();
  beforeAll(() => server.start());
  afterAll(() => server.stop());
  beforeEach(() => {
    server.seen.length = 0;
  });
  const token = 'ExponentPushToken[abcdefghijklmnop]';

  const sender = (over: Partial<ConstructorParameters<typeof ExpoPushSender>[0]> = {}) =>
    new ExpoPushSender({ url: `${server.baseUrl}/push/send`, timeoutMs: 300, ...over });

  it('envia o texto fixo e lê o ticket', async () => {
    server.reply(200, { data: { status: 'ok', id: 'x' } });
    await expect(sender({ accessToken: 'expo-access' }).send({ token, message: PUSH_MESSAGE })).resolves.toBe(
      'SENT',
    );
    const request = server.first();
    expect(request.headers.authorization).toBe('Bearer expo-access');
    expect(JSON.parse(request.body)).toEqual({
      to: token,
      title: PUSH_MESSAGE.title,
      body: PUSH_MESSAGE.body,
      data: PUSH_MESSAGE.data,
      sound: 'default',
    });
  });

  it('sem token de acesso não manda Authorization e aceita ticket em lista', async () => {
    server.reply(200, { data: [{ status: 'ok' }] });
    await expect(sender().send({ token, message: PUSH_MESSAGE })).resolves.toBe('SENT');
    expect(server.first().headers.authorization).toBeUndefined();
  });

  it('DeviceNotRegistered é resultado, não erro', async () => {
    server.reply(200, { data: { status: 'error', details: { error: 'DeviceNotRegistered' } } });
    await expect(sender().send({ token, message: PUSH_MESSAGE })).resolves.toBe('DEVICE_NOT_REGISTERED');
  });

  it('outros erros do ticket e respostas fora do formato lançam PushDeliveryError', async () => {
    server.reply(200, { data: { status: 'error', details: { error: 'MessageTooBig' } } });
    await expect(sender().send({ token, message: PUSH_MESSAGE })).rejects.toMatchObject({
      name: 'PushDeliveryError',
      reason: 'MessageTooBig',
    });
    server.reply(200, {});
    await expect(sender().send({ token, message: PUSH_MESSAGE })).rejects.toBeInstanceOf(PushDeliveryError);
    server.reply(200, 'not json');
    await expect(sender().send({ token, message: PUSH_MESSAGE })).rejects.toBeInstanceOf(PushDeliveryError);
    server.reply(400, {});
    await expect(sender().send({ token, message: PUSH_MESSAGE })).rejects.toBeInstanceOf(PushDeliveryError);
  });

  it.each([429, 500, 503])('HTTP %s é indisponibilidade e não repete na chamada', async (status) => {
    server.reply(status, {});
    await expect(sender().send({ token, message: PUSH_MESSAGE })).rejects.toBeInstanceOf(
      PushUnavailableError,
    );
    expect(server.seen).toHaveLength(1);
  });

  it('timeout e erro de rede são indisponibilidade', async () => {
    server.handler = () => undefined;
    await expect(sender({ timeoutMs: 50 }).send({ token, message: PUSH_MESSAGE })).rejects.toBeInstanceOf(
      PushUnavailableError,
    );
    const failing = jest.fn().mockRejectedValue(new TypeError('fetch failed'));
    await expect(
      sender({ fetchImpl: failing }).send({ token, message: PUSH_MESSAGE }),
    ).rejects.toBeInstanceOf(PushUnavailableError);
  });

  it('o breaker abre com falhas seguidas e libera o envio depois', async () => {
    const guarded = sender({ breakerThreshold: 2, halfOpenAfterMs: 60_000 });
    server.reply(503, {});
    await expect(guarded.send({ token, message: PUSH_MESSAGE })).rejects.toBeInstanceOf(PushUnavailableError);
    await expect(guarded.send({ token, message: PUSH_MESSAGE })).rejects.toBeInstanceOf(PushUnavailableError);
    await expect(guarded.send({ token, message: PUSH_MESSAGE })).rejects.toBeInstanceOf(PushCircuitOpenError);
    expect(server.seen).toHaveLength(2);
  });
});

describe('MockPushSender (R-PSH-08)', () => {
  it('só registra o envio, com o token mascarado', async () => {
    const { logger, text } = memoryLogger();
    const token = 'ExponentPushToken[abcdefghijklmnop]';
    await expect(new MockPushSender(logger).send({ token, message: PUSH_MESSAGE })).resolves.toBe('SENT');
    expect(text()).toContain('would be sent');
    expect(text()).not.toContain(token);
  });
});
