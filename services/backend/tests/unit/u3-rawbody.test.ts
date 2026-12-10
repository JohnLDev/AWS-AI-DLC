import request from 'supertest';
import { createHttpApp } from '../../src/platform/http/app';
import { rawBodyOf } from '../../src/platform/http/raw-body';
import { RouteConfigurationError, type RouteDefinition } from '../../src/platform/http/routes';
import { memoryLogger } from '../helpers';

const MB = 1024 * 1024;

function build(rawBodyRoutes = [{ path: '/raw', limitBytes: MB }], routes: RouteDefinition[] = []) {
  const { logger } = memoryLogger();
  return createHttpApp({
    logger,
    routes: [
      {
        method: 'post',
        path: '/raw',
        access: { kind: 'public', reason: 'test' },
        handler: (req, res) => {
          const bytes = rawBodyOf(req);
          res.json({ length: bytes.length, text: bytes.toString('utf8').slice(0, 40) });
        },
      },
      {
        method: 'post',
        path: '/json',
        access: { kind: 'public', reason: 'test' },
        handler: (req, res) => {
          res.json({ kind: typeof req.body, keys: Object.keys(req.body as object) });
        },
      },
      ...routes,
    ],
    rawBodyRoutes,
  });
}

describe('rawBodyRoutes (U3, NFR Design seção 1)', () => {
  it('a rota listada recebe os bytes exatos, sem reescrever o JSON', async () => {
    const exact = '{ "b": 1,   "a": "á" }';
    const res = await request(build()).post('/raw').set('content-type', 'application/json').send(exact);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ length: Buffer.byteLength(exact), text: exact });
  });

  it('aceita qualquer content-type na rota bruta', async () => {
    const res = await request(build()).post('/raw').set('content-type', 'text/plain').send('abc');
    expect(res.body).toEqual({ length: 3, text: 'abc' });
  });

  it('as outras rotas continuam lendo JSON e com o limite de 100 KB', async () => {
    const app = build();
    const ok = await request(app).post('/json').send({ x: 1 });
    expect(ok.body).toEqual({ kind: 'object', keys: ['x'] });
    const big = await request(app)
      .post('/json')
      .send({ blob: 'x'.repeat(200 * 1024) });
    expect(big.status).toBe(413);
  });

  it('o limite de 1 MB vale só na rota bruta', async () => {
    const app = build();
    const accepted = await request(app)
      .post('/raw')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ blob: 'x'.repeat(200 * 1024) }));
    expect(accepted.status).toBe(200);
    const tooBig = await request(app)
      .post('/raw')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ blob: 'x'.repeat(MB + 10) }));
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('corpo vazio devolve 400 VALIDATION_FAILED', async () => {
    const res = await request(build()).post('/raw');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.fields).toEqual([{ field: '(body)', code: 'EMPTY_BODY' }]);
  });

  it('um caminho listado que não é rota registrada impede a inicialização', () => {
    expect(() => build([{ path: '/outra', limitBytes: MB }])).toThrow(RouteConfigurationError);
  });
});
