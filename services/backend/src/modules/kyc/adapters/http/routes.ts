import { z } from 'zod';
import type { RawBodyRoute } from '../../../../platform/http/app';
import { rawBodyOf } from '../../../../platform/http/raw-body';
import type { RouteDefinition } from '../../../../platform/http/routes';
import { validate } from '../../../../platform/http/validate';
import type { KycService } from '../../application/kyc-service';

export const WEBHOOK_PATH = '/v1/webhooks/didit';
/** Eventos com o objeto `decision` passam dos 100 KB das outras rotas (U3-NFR-SEG-01). */
export const KYC_RAW_BODY_ROUTES: readonly RawBodyRoute[] = [{ path: WEBHOOK_PATH, limitBytes: 1_048_576 }];

const accountIdOnly = z.object({ accountId: z.uuid().optional() }).strict();
const sdkCompletion = z
  .object({ accountId: z.uuid().optional(), sdkResult: z.string().max(32).optional() })
  .strict();

const accountIdOf = (res: { locals: Record<string, unknown> }) => String(res.locals.accountId);

/** Rotas do KYC. A conta vem sempre do token, e o `accountId` do corpo só é conferido (R-SES-03). */
export function kycRoutes(service: KycService): RouteDefinition[] {
  const jwt = { kind: 'authenticated', authenticator: 'jwt' } as const;
  return [
    {
      method: 'post',
      path: '/v1/kyc/sessions',
      access: jwt,
      handler: async (req, res) => {
        const body = validate(accountIdOnly, req.body ?? {});
        res.status(201).json(await service.startSession(accountIdOf(res), body.accountId));
      },
    },
    {
      method: 'post',
      path: '/v1/kyc/sessions/current/sdk-completions',
      access: jwt,
      handler: async (req, res) => {
        const body = validate(sdkCompletion, req.body ?? {});
        await service.markSdkFinished(accountIdOf(res), body.accountId, body.sdkResult);
        res.status(204).end();
      },
    },
    {
      method: 'post',
      path: WEBHOOK_PATH,
      access: { kind: 'public', reason: 'authenticated by the HMAC signature of the Didit webhook' },
      handler: async (req, res) => {
        await service.handleWebhook({
          rawBody: rawBodyOf(req),
          headers: req.headers,
          origin: String(res.locals.clientIp),
        });
        res.status(200).end();
      },
    },
  ];
}
