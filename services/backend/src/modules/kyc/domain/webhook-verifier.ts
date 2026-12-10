import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { canonicalJson } from './canonical-json';

/** Tolerância entre o `X-Timestamp` e o relógio do servidor (R-WHK-03). */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

export const webhookEnvelopeSchema = z.object({
  webhook_type: z.string().min(1).max(64),
  event_id: z.string().min(1).max(200),
  session_id: z.string().min(1).max(200),
  status: z.string().min(1).max(64),
  vendor_data: z.string().max(200).nullish(),
  timestamp: z.number().optional(),
  created_at: z.number().optional(),
});
export type WebhookEnvelope = z.infer<typeof webhookEnvelopeSchema>;

export type WebhookRejection = 'STALE_TIMESTAMP' | 'INVALID_SIGNATURE' | 'INVALID_BODY';
export type WebhookVerification =
  { ok: true; envelope: WebhookEnvelope } | { ok: false; reason: WebhookRejection };

export interface VerifyWebhookInput {
  rawBody: Buffer;
  /** Cabeçalhos com nomes em minúsculas (como o Express entrega). */
  headers: Readonly<Record<string, string | string[] | undefined>>;
  now: Date;
  secret: string;
}

const V2_HEADERS = ['x-signature-v2', 'x-signature-v2-previous'] as const;
const RAW_HEADERS = ['x-signature', 'x-signature-previous'] as const;

function headerValue(headers: VerifyWebhookInput['headers'], name: string): string | undefined {
  const value = headers[name];
  const single = Array.isArray(value) ? value[0] : value;
  return single === undefined || single === '' ? undefined : single.trim();
}

function hmacHex(secret: string, data: string | Buffer): string {
  return createHmac('sha256', secret).update(data).digest('hex');
}

/** Comparação em tempo constante. O tamanho do esperado (64 hexadecimais) é público, então só ele sai antes. */
function safeEqualHex(received: string, expected: string): boolean {
  const a = Buffer.from(received.toLowerCase(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function timestampIsFresh(headers: VerifyWebhookInput['headers'], now: Date): boolean {
  const raw = headerValue(headers, 'x-timestamp');
  if (!raw || !/^\d{1,12}$/.test(raw)) return false;
  return Math.abs(Math.floor(now.getTime() / 1000) - Number(raw)) <= WEBHOOK_TOLERANCE_SECONDS;
}

/**
 * Verificação do webhook da Didit (R-WHK-03 a 05). Função pura, sem rede e sem banco.
 *
 * 1. `X-Timestamp` dentro de 300 s.
 * 2. Assinatura: `X-Signature-V2` sobre o JSON canônico e `X-Signature` sobre os bytes brutos, cada um com a variante
 *    `-Previous` da troca de segredo. Todas as comparações são calculadas, sem saída antecipada, para o tempo não
 *    revelar qual cabeçalho confere. Corpo que não é JSON falha aqui, sem revelar o motivo.
 * 3. Schema do envelope.
 *
 * Nunca aceita `X-Signature-Simple`: ele autentica o envelope, mas não a decisão.
 */
export function verifyDiditWebhook(input: VerifyWebhookInput): WebhookVerification {
  if (!timestampIsFresh(input.headers, input.now)) return { ok: false, reason: 'STALE_TIMESTAMP' };

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.rawBody.toString('utf8'));
  } catch {
    return { ok: false, reason: 'INVALID_SIGNATURE' };
  }

  const expectedV2 = hmacHex(input.secret, canonicalJson(parsed));
  const expectedRaw = hmacHex(input.secret, input.rawBody);
  let matched = false;
  for (const name of V2_HEADERS) {
    const received = headerValue(input.headers, name);
    const equal = received !== undefined && safeEqualHex(received, expectedV2);
    matched = matched || equal;
  }
  for (const name of RAW_HEADERS) {
    const received = headerValue(input.headers, name);
    const equal = received !== undefined && safeEqualHex(received, expectedRaw);
    matched = matched || equal;
  }
  if (!matched) return { ok: false, reason: 'INVALID_SIGNATURE' };

  const envelope = webhookEnvelopeSchema.safeParse(parsed);
  if (!envelope.success) return { ok: false, reason: 'INVALID_BODY' };
  return { ok: true, envelope: envelope.data };
}
