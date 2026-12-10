import type { Request } from 'express';
import { Errors } from './problem';

/**
 * Bytes do corpo de uma rota listada em `rawBodyRoutes`. Corpo vazio ou ausente é `400`: o `express.raw`
 * deixa `{}` em `req.body` quando não há corpo.
 */
export function rawBodyOf(req: Request): Buffer {
  const body: unknown = req.body;
  if (!Buffer.isBuffer(body) || body.length === 0) {
    throw Errors.validation([{ field: '(body)', code: 'EMPTY_BODY' }]);
  }
  return body;
}
