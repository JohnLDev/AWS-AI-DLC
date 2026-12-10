import pino, { type Logger } from 'pino';
import { currentContext } from './context';

/**
 * SECURITY-03 e U1-NFR-SEG-03: campos sensíveis nunca aparecem no log.
 * Os caminhos cobrem o objeto no primeiro e no segundo nível (ex.: `body.cpf`, `input.password`).
 * `code` e `name` não entram na lista porque identificam erros; o código do celular usa `verificationCode`.
 */
const SENSITIVE_KEYS = [
  'password',
  'token',
  'accessToken',
  'refreshToken',
  'sessionToken',
  'draftToken',
  'verificationCode',
  'phoneCode',
  'cpf',
  'email',
  'fullName',
  'monthlyIncome',
  'phone',
  'authorization',
  'cookie',
  'secret',
];

export const REDACT_PATHS = [
  ...SENSITIVE_KEYS,
  ...SENSITIVE_KEYS.map((key) => `*.${key}`),
  'req.headers.authorization',
  'req.headers.cookie',
  'headers.authorization',
  'headers["x-registration-token"]',
  'req.headers["x-registration-token"]',
  '*.*.password',
];

export function createLogger(options: {
  service: 'api' | 'worker';
  level: string;
  version: string;
  destination?: pino.DestinationStream;
}): Logger {
  return pino(
    {
      level: options.level,
      base: { service: options.service, version: options.version },
      timestamp: pino.stdTimeFunctions.isoTime,
      messageKey: 'message',
      formatters: { level: (label) => ({ level: label }) },
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      mixin: () => {
        const context = currentContext();
        return context ? { correlationId: context.correlationId } : {};
      },
    },
    options.destination,
  );
}

export type { Logger };
