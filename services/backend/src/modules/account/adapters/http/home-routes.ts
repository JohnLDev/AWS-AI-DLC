import type { RouteDefinition } from '../../../../platform/http/routes';
import type { HomeService } from '../../application/home-service';

/** `GET /v1/home` (AUT-06): só conta aprovada. A conta vem do token, nunca da URL (R-HOM-04). */
export function homeRoutes(service: HomeService): RouteDefinition[] {
  return [
    {
      method: 'get',
      path: '/v1/home',
      access: { kind: 'authenticated', authenticator: 'jwt' },
      handler: async (_req, res) => {
        res.json(await service.getHome(String(res.locals.accountId)));
      },
    },
  ];
}
