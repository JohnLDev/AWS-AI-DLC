import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { runWithContext } from '../observability/context';

export const CORRELATION_HEADER = 'x-correlation-id';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** R3.1: reaproveita o ID recebido só se for um UUID válido; caso contrário, gera um novo. */
export function resolveCorrelationId(received: unknown): string {
  return typeof received === 'string' && UUID.test(received) ? received.toLowerCase() : randomUUID();
}

export function correlationMiddleware(req: Request, res: Response, next: NextFunction): void {
  const correlationId = resolveCorrelationId(req.header(CORRELATION_HEADER));
  res.locals.correlationId = correlationId;
  res.setHeader(CORRELATION_HEADER, correlationId);
  runWithContext({ correlationId }, next);
}
