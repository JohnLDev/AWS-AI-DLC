import type { RouteDefinition } from './routes';

export type DeepCheck = () => Promise<boolean>;

/** R4: `/health` não acessa dependências; `/health/deep` verifica só o PostgreSQL. */
export function healthRoutes(postgresCheck: DeepCheck): RouteDefinition[] {
  return [
    {
      method: 'get',
      path: '/health',
      access: { kind: 'public', reason: 'ALB target group health check' },
      handler: (_req, res) => {
        res.status(200).json({ status: 'ok' });
      },
    },
    {
      method: 'get',
      path: '/health/deep',
      access: {
        kind: 'public',
        reason: 'internal monitoring; blocked for external callers by ALB rule (U1b)',
      },
      handler: async (_req, res) => {
        const ok = await postgresCheck().catch(() => false);
        res
          .status(ok ? 200 : 503)
          .json({ status: ok ? 'ok' : 'degraded', checks: { postgres: ok ? 'ok' : 'fail' } });
      },
    },
  ];
}
