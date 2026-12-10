import { z } from 'zod';
import type { RouteDefinition } from '../../../../platform/http/routes';
import { validate } from '../../../../platform/http/validate';
import type { NotificationService } from '../../application/notification-service';

const pushTokenBody = z
  .object({
    token: z.string().min(1).max(120),
    platform: z.enum(['ios', 'android']),
    accountId: z.uuid().optional(),
  })
  .strict();

/** Token de push (NOT-01). A U4 chama o `DELETE` no logout (R-PSH-04). */
export function notificationRoutes(service: NotificationService): RouteDefinition[] {
  const jwt = { kind: 'authenticated', authenticator: 'jwt' } as const;
  return [
    {
      method: 'put',
      path: '/v1/push-tokens/current',
      access: jwt,
      handler: async (req, res) => {
        await service.registerPushToken(String(res.locals.accountId), validate(pushTokenBody, req.body));
        res.status(204).end();
      },
    },
    {
      method: 'delete',
      path: '/v1/push-tokens/current',
      access: jwt,
      handler: async (_req, res) => {
        await service.removePushToken(String(res.locals.accountId));
        res.status(204).end();
      },
    },
  ];
}
