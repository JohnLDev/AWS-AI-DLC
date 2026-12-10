import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import { Errors } from './problem';

export const CLOUDFRONT_VIEWER_ADDRESS = 'cloudfront-viewer-address';

/** IPv6 é reduzido ao prefixo /64, porque um cliente pode trocar de endereço dentro dele (NFR Design U2, seção 1). */
export function limitKeyForIp(ip: string): string | null {
  const unwrapped = ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
  const family = isIP(unwrapped);
  if (family === 4) return unwrapped;
  if (family !== 6) return null;
  const expanded = expandIpv6(unwrapped);
  return `${expanded.slice(0, 4).join(':')}::/64`;
}

function expandIpv6(ip: string): string[] {
  const [head = '', tail = ''] = ip.split('::');
  const headParts = head ? head.split(':') : [];
  const tailParts = ip.includes('::') ? (tail ? tail.split(':') : []) : [];
  const missing = 8 - headParts.length - tailParts.length;
  const parts = ip.includes('::') ? [...headParts, ...Array(missing).fill('0'), ...tailParts] : headParts;
  return parts.map((part) => part.toLowerCase().replace(/^0+(?=.)/, ''));
}

/** `CloudFront-Viewer-Address`: `IPv4:porta` ou `IPv6:porta` (sem colchetes). */
export function parseViewerAddress(value: string | undefined): string | null {
  if (!value) return null;
  const separator = value.lastIndexOf(':');
  if (separator <= 0) return null;
  const ip = value.slice(0, separator);
  const port = value.slice(separator + 1);
  if (!/^\d{1,5}$/.test(port)) return null;
  return isIP(ip) ? ip : null;
}

/**
 * Define `res.locals.clientIp` (chave de limite por IP). Em modo `cloudfront`, um cabeçalho ausente ou
 * inválido recusa a requisição (falha fechada), em vez de usar um IP genérico compartilhado por todos.
 */
export function clientIpMiddleware(source: 'socket' | 'cloudfront') {
  return (req: Request, res: Response, next: NextFunction) => {
    const raw =
      source === 'cloudfront'
        ? parseViewerAddress(req.header(CLOUDFRONT_VIEWER_ADDRESS))
        : (req.socket.remoteAddress ?? null);
    const key = raw ? limitKeyForIp(raw) : null;
    if (!key) {
      next(Errors.validation([{ field: 'client-ip', code: 'INVALID_CLIENT_ADDRESS' }]));
      return;
    }
    res.locals.clientIp = key;
    next();
  };
}
