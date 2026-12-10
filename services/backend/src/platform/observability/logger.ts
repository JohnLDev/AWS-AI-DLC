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
  // U3: credenciais da Didit, assinatura do webhook e token de push (U3-NFR-SEG-05).
  'apiKey',
  'webhookSecret',
  'session_token',
  'signature',
  'pushToken',
  'expoPushToken',
  'DIDIT_API_KEY',
  'DIDIT_WEBHOOK_SECRET',
  'EXPO_ACCESS_TOKEN',
  // U4: chave do bloqueio (HMAC do CPF) e hash do refresh token (U4-NFR-SEG-04).
  'cpfKey',
  'tokenHash',
];

/** Cabeçalhos com nome composto: precisam da notação com colchetes. */
const SENSITIVE_HEADERS = [
  'x-api-key',
  'x-signature',
  'x-signature-v2',
  'x-signature-previous',
  'x-signature-v2-previous',
  'x-signature-simple',
];

export const REDACT_PATHS = [
  ...SENSITIVE_KEYS,
  ...SENSITIVE_KEYS.map((key) => `*.${key}`),
  'req.headers.authorization',
  'req.headers.cookie',
  'headers.authorization',
  'headers["x-registration-token"]',
  'req.headers["x-registration-token"]',
  ...SENSITIVE_HEADERS.flatMap((name) => [`headers["${name}"]`, `req.headers["${name}"]`]),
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
