import type { NextFunction, Request, Response } from 'express';
import { Errors } from '../../../../platform/http/problem';
import type { Authenticator } from '../../../../platform/http/routes';
import type { RegistrationService } from '../../../registration/application/registration-service';
import type { IdentityProvider } from '../../domain/identity';

export const DRAFT_TOKEN_HEADER = 'x-registration-token';

/** R-AUT-01 (F-U2-5): valida o JWT em toda requisição e define `res.locals.accountId`. */
export function jwtAuthenticator(identity: IdentityProvider): Authenticator {
  return (req: Request, res: Response, next: NextFunction) => {
    const header = req.header('authorization') ?? '';
    const match = /^Bearer ([A-Za-z0-9._~+/=-]{20,4096})$/.exec(header);
    if (!match?.[1]) {
      next(Errors.unauthorized());
      return;
    }
    identity
      .verifyAccessToken(match[1])
      .then((claims) => {
        res.locals.accountId = claims.accountId;
        next();
      })
      .catch(() => next(Errors.unauthorized()));
  };
}

/** R-DRF-02: resolve o rascunho pelo `X-Registration-Token` e define `res.locals.draft`. */
export function draftAuthenticator(
  registration: RegistrationService,
  options: { allowCompleted?: boolean } = {},
): Authenticator {
  return (req: Request, res: Response, next: NextFunction) => {
    registration
      .resolve(req.header(DRAFT_TOKEN_HEADER), options)
      .then((draft) => {
        res.locals.draft = draft;
        next();
      })
      .catch(next);
  };
}
