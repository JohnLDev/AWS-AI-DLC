import { isValidCpf, normalizeCpf } from '@kyc/shared';
import { z } from 'zod';
import type { RouteDefinition } from '../../../../platform/http/routes';
import { MINUTE_MS, type RateLimiter } from '../../../../platform/rate-limit/limiter';
import { validate } from '../../../../platform/http/validate';
import type { LoginService } from '../../application/login-service';
import type { SessionService } from '../../application/session-service';
import { IdentityUnavailableError } from '../../domain/identity';
import { Errors } from '../../../../platform/http/problem';

const loginBody = z
  .object({
    cpf: z.string().max(20).refine(isValidCpf, { message: 'INVALID_CPF' }).transform(normalizeCpf),
    password: z.string().min(1).max(128),
  })
  .strict();
const refreshToken = z.string().min(20).max(4096);
const refreshBody = z.object({ refreshToken }).strict();

export interface AuthRouteDeps {
  login: LoginService;
  sessions: SessionService;
  limiter: RateLimiter;
  refreshPerIpMinute: number;
}

/** Rotas de acesso (U4). Login e renovação são públicas, com o motivo documentado (R-LGN, R-SSN). */
export function authRoutes(deps: AuthRouteDeps): RouteDefinition[] {
  const ipOf = (res: { locals: Record<string, unknown> }) => String(res.locals.clientIp);
  return [
    {
      method: 'post',
      path: '/v1/auth/sessions',
      access: {
        kind: 'public',
        reason: 'login com CPF e senha, protegido por limite de taxa e bloqueio progressivo',
      },
      handler: async (req, res) => {
        const body = validate(loginBody, req.body);
        res.json(await deps.login.login({ cpf: body.cpf, password: body.password, origin: ipOf(res) }));
      },
    },
    {
      method: 'post',
      path: '/v1/auth/sessions/refresh',
      access: { kind: 'public', reason: 'autenticada pelo próprio refresh token, com limite de taxa por IP' },
      handler: async (req, res) => {
        const body = validate(refreshBody, req.body);
        await deps.limiter.consume(
          { name: 'refresh:ip', limit: deps.refreshPerIpMinute, windowMs: MINUTE_MS },
          ipOf(res),
        );
        try {
          res.json(await deps.sessions.refresh(body.refreshToken));
        } catch (error) {
          if (error instanceof IdentityUnavailableError) throw Errors.providerUnavailable();
          throw error;
        }
      },
    },
    {
      method: 'delete',
      path: '/v1/auth/sessions/current',
      access: { kind: 'authenticated', authenticator: 'jwt' },
      handler: async (req, res) => {
        const body = validate(refreshBody, req.body);
        await deps.sessions.revoke(String(res.locals.accountId), body.refreshToken);
        res.status(204).end();
      },
    },
  ];
}
