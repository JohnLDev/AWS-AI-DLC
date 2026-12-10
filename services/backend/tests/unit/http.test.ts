import request from 'supertest';
import { z } from 'zod';
import { createHttpApp } from '../../src/platform/http/app';
import { healthRoutes } from '../../src/platform/http/health';
import { ApiError, Errors } from '../../src/platform/http/problem';
import { RouteConfigurationError, type RouteDefinition } from '../../src/platform/http/routes';
import { validate } from '../../src/platform/http/validate';
import { resolveCorrelationId } from '../../src/platform/http/correlation';
import { memoryLogger } from '../helpers';

function buildApp(routes: RouteDefinition[] = [], postgresOk = true) {
  const { logger, lines, text } = memoryLogger();
  const app = createHttpApp({
    logger,
    routes: [
      ...healthRoutes(async () => postgresOk),
      {
        method: 'post',
        path: '/echo',
        access: { kind: 'public', reason: 'test' },
        handler: (req, res) => {
          const body = validate(z.object({ cpf: z.string().length(11), age: z.number().int() }), req.body);
          res.status(200).json(body);
        },
      },
      {
        method: 'get',
        path: '/boom',
        access: { kind: 'public', reason: 'test' },
        handler: () => {
          throw new Error('db password=secret leaked at /var/app/internal.ts');
        },
      },
      {
        method: 'get',
        path: '/locked',
        access: { kind: 'public', reason: 'test' },
        handler: () => {
          throw new ApiError(423, 'LOCKED', 'Locked', 'Try again later.', {
            retryAt: '2026-12-09T12:15:00.000Z',
          });
        },
      },
      {
        method: 'get',
        path: '/private',
        access: { kind: 'authenticated', authenticator: 'jwt' },
        handler: (_req, res) => {
          res.json({ ok: true });
        },
      },
      ...routes,
    ],
    authenticators: { jwt: (_req, _res, next) => next(Errors.unauthorized()) },
  });
  return { app, lines, text };
}

describe('health checks (R4)', () => {
  it('/health responde 200 sem dependências', async () => {
    const res = await request(buildApp([], false).app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('/health/deep responde 503 quando o PostgreSQL falha', async () => {
    const res = await request(buildApp([], false).app).get('/health/deep');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'degraded', checks: { postgres: 'fail' } });
  });

  it('/health/deep responde 200 quando o PostgreSQL responde', async () => {
    const res = await request(buildApp([], true).app).get('/health/deep');
    expect(res.body.checks.postgres).toBe('ok');
  });
});

describe('formato de erro (R2)', () => {
  it('validação devolve VALIDATION_FAILED com campos e sem os valores enviados', async () => {
    const res = await request(buildApp().app).post('/echo').send({ cpf: '123', age: 'x' });
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED', status: 400, type: 'about:blank' });
    expect(res.body.fields.map((f: { field: string }) => f.field).sort()).toEqual(['age', 'cpf']);
    expect(JSON.stringify(res.body)).not.toContain('123');
  });

  it('instance traz o ID de correlação, igual ao cabeçalho da resposta', async () => {
    const res = await request(buildApp().app).post('/echo').send({});
    expect(res.body.instance).toBe(`urn:request:${res.headers['x-correlation-id']}`);
  });

  it('erro não tratado vira 500 genérico; o detalhe vai só para o log', async () => {
    const { app, text } = buildApp();
    const res = await request(app).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({
      code: 'INTERNAL_ERROR',
      detail: 'Something went wrong. Try again later.',
    });
    expect(JSON.stringify(res.body)).not.toMatch(/password|internal\.ts|stack/);
    expect(text()).toContain('unhandled error');
  });

  it('ApiError inclui retryAt quando informado', async () => {
    const res = await request(buildApp().app).get('/locked');
    expect(res.status).toBe(423);
    expect(res.body).toMatchObject({ code: 'LOCKED', retryAt: '2026-12-09T12:15:00.000Z' });
  });

  it('rota desconhecida devolve NOT_FOUND em problem+json', async () => {
    const res = await request(buildApp().app).get('/nada');
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
  });

  it('JSON inválido devolve INVALID_JSON', async () => {
    const res = await request(buildApp().app)
      .post('/echo')
      .set('content-type', 'application/json')
      .send('{"a":');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_JSON');
  });

  it('corpo acima de 100 KB devolve PAYLOAD_TOO_LARGE', async () => {
    const res = await request(buildApp().app)
      .post('/echo')
      .send({ cpf: 'x'.repeat(110 * 1024) });
    expect(res.status).toBe(413);
    expect(res.body.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('rotas fechadas por padrão (SECURITY-08)', () => {
  it('rota autenticada passa pelo autenticador', async () => {
    const res = await request(buildApp().app).get('/private');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
  });

  it('rota autenticada com autenticador desconhecido impede a inicialização', () => {
    expect(() =>
      buildApp([
        {
          method: 'get',
          path: '/x',
          access: { kind: 'authenticated', authenticator: 'nope' },
          handler: () => undefined,
        },
      ]),
    ).toThrow(RouteConfigurationError);
  });

  it('rota pública precisa documentar o motivo', () => {
    expect(() =>
      buildApp([
        { method: 'get', path: '/y', access: { kind: 'public', reason: '' }, handler: () => undefined },
      ]),
    ).toThrow(RouteConfigurationError);
  });
});

describe('ID de correlação (R3)', () => {
  it('reaproveita UUID válido recebido', async () => {
    const id = '8f9c2a3e-1b2c-4d5e-8f60-123456789abc';
    const res = await request(buildApp().app).get('/health').set('x-correlation-id', id);
    expect(res.headers['x-correlation-id']).toBe(id);
  });

  it('gera um novo quando o recebido não é UUID', () => {
    const generated = resolveCorrelationId('abc; DROP TABLE');
    expect(generated).toMatch(/^[0-9a-f-]{36}$/);
    expect(resolveCorrelationId(undefined)).not.toBe(generated);
  });

  it('o log da requisição traz o ID de correlação e não traz o corpo', async () => {
    const { app, lines } = buildApp();
    const res = await request(app).post('/echo').send({ cpf: '52998224725', age: 30 });
    const entry = lines.find((l) => l.message === 'request completed');
    expect(entry).toMatchObject({
      correlationId: res.headers['x-correlation-id'],
      status: 200,
      service: 'api',
    });
    expect(JSON.stringify(lines)).not.toContain('52998224725');
  });
});
