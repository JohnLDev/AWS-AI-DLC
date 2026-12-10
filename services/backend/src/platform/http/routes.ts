import type { NextFunction, Request, RequestHandler, Response, Router } from 'express';

/**
 * Rotas fechadas por padrão (SECURITY-08): toda rota declara o acesso. Uma rota autenticada
 * precisa de um autenticador registrado, ou a aplicação não inicia.
 */
export type RouteAccess =
  { kind: 'public'; reason: string } | { kind: 'authenticated'; authenticator: string };

export interface RouteDefinition {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  access: RouteAccess;
  handler: (req: Request, res: Response) => Promise<void> | void;
}

export type Authenticator = RequestHandler;

export class RouteConfigurationError extends Error {}

export function registerRoutes(
  router: Router,
  routes: readonly RouteDefinition[],
  authenticators: Readonly<Record<string, Authenticator>>,
): void {
  for (const route of routes) {
    const chain: RequestHandler[] = [];
    if (route.access.kind === 'authenticated') {
      const authenticator = authenticators[route.access.authenticator];
      if (!authenticator) {
        throw new RouteConfigurationError(
          `route ${route.method.toUpperCase()} ${route.path} requires unknown authenticator "${route.access.authenticator}"`,
        );
      }
      chain.push(authenticator);
    } else if (!route.access.reason) {
      throw new RouteConfigurationError(`public route ${route.path} must document a reason`);
    }
    chain.push(async (req: Request, res: Response, next: NextFunction) => {
      try {
        await route.handler(req, res);
      } catch (error) {
        next(error);
      }
    });
    router[route.method](route.path, ...chain);
  }
}
