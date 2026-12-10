import { z } from 'zod';
import type { RouteDefinition } from '../../../../platform/http/routes';
import { validate } from '../../../../platform/http/validate';
import type { AccountService } from '../../application/account-service';

const accountIdOnly = z.object({ accountId: z.uuid().optional() }).strict();

/** Rotas da conta (U3). Nenhuma recebe a conta pela URL: ela vem do token (R-ACC-01). */
export function accountRoutes(service: AccountService): RouteDefinition[] {
  const jwt = { kind: 'authenticated', authenticator: 'jwt' } as const;
  return [
    {
      method: 'get',
      path: '/v1/accounts/me',
      access: jwt,
      handler: async (_req, res) => {
        res.json(await service.getMyAccount(String(res.locals.accountId)));
      },
    },
    {
      method: 'post',
      path: '/v1/accounts/me/kyc-retries',
      access: jwt,
      handler: async (req, res) => {
        const body = validate(accountIdOnly, req.body ?? {});
        res.json(await service.requestKycRetry(String(res.locals.accountId), body.accountId));
      },
    },
  ];
}
