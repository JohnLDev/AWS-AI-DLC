import express, { type ErrorRequestHandler, type Express, type RequestHandler } from 'express';
import type { Logger } from 'pino';
import { correlationMiddleware } from './correlation';
import { ApiError, Errors, PROBLEM_CONTENT_TYPE, toProblem } from './problem';
import { RouteConfigurationError, registerRoutes, type Authenticator, type RouteDefinition } from './routes';

export const BODY_LIMIT = '100kb';

export interface HttpAppOptions {
  logger: Logger;
  routes: readonly RouteDefinition[];
  authenticators?: Readonly<Record<string, Authenticator>>;
  /** Middlewares executados antes das rotas (ex.: IP do cliente). */
  middlewares?: readonly RequestHandler[];
  /**
   * Rotas que precisam dos bytes exatos do corpo (assinatura do webhook, U3). O `express.raw` com limite próprio
   * é montado só nelas, antes do `express.json` global. Cada caminho precisa existir em `routes`.
   */
  rawBodyRoutes?: readonly RawBodyRoute[];
}

export interface RawBodyRoute {
  path: string;
  limitBytes: number;
}

interface BodyParserError {
  type?: string;
}

function mapError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  const type = (error as BodyParserError | undefined)?.type;
  if (type === 'entity.too.large') return Errors.payloadTooLarge();
  if (type === 'entity.parse.failed') return Errors.invalidJson();
  return Errors.internal();
}

/** Fluxo F2 (business-logic-model.md, U1). */
export function createHttpApp(options: HttpAppOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(correlationMiddleware);

  const requestLog: RequestHandler = (req, res, next) => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
      // Sem corpo, sem query string e sem cabeçalhos: nenhum dado pessoal no log de acesso.
      options.logger.info(
        { route: req.route?.path ?? 'unmatched', method: req.method, status: res.statusCode, durationMs },
        'request completed',
      );
    });
    next();
  };
  app.use(requestLog);

  mountRawBodyRoutes(app, options.routes, options.rawBodyRoutes ?? []);
  app.use(express.json({ limit: BODY_LIMIT }));
  for (const middleware of options.middlewares ?? []) app.use(middleware);

  const router = express.Router();
  registerRoutes(router, options.routes, options.authenticators ?? {});
  app.use(router);

  app.use((_req, _res, next) => next(Errors.notFound()));

  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    const apiError = mapError(error);
    if (apiError.status >= 500) {
      // R2.4: o detalhe da exceção vai só para o log, nunca para a resposta.
      options.logger.error({ err: error }, 'unhandled error');
    }
    res
      .status(apiError.status)
      .type(PROBLEM_CONTENT_TYPE)
      .send(JSON.stringify(toProblem(apiError, String(res.locals.correlationId ?? 'unknown'))));
  };
  app.use(errorHandler);

  return app;
}

function mountRawBodyRoutes(
  app: Express,
  routes: readonly RouteDefinition[],
  rawRoutes: readonly RawBodyRoute[],
): void {
  for (const raw of rawRoutes) {
    const methods = new Set(routes.filter((route) => route.path === raw.path).map((route) => route.method));
    if (methods.size === 0) {
      throw new RouteConfigurationError(`rawBodyRoutes lists ${raw.path}, which is not a registered route`);
    }
    // O body-parser marca a requisição como lida, e o express.json global a ignora.
    const parser = express.raw({ type: () => true, limit: raw.limitBytes });
    for (const method of methods) app[method](raw.path, parser);
  }
}
