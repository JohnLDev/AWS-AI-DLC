import { BrokenCircuitError, type IPolicy } from 'cockatiel';
import { composePolicy, createBreaker, isTimeout } from '../../../../platform/resilience/policies';
import type { PushMessage, PushSender, PushSendResult } from '../../application/ports';
import { PushCircuitOpenError, PushDeliveryError, PushUnavailableError } from '../../domain/push-errors';

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

export interface ExpoPushSenderOptions {
  accessToken?: string;
  url?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  breakerThreshold?: number;
  halfOpenAfterMs?: number;
}

/** Só a indisponibilidade conta para o breaker. `DeviceNotRegistered` e recusas do cliente não contam. */
const countsAsFailure = (error: unknown): boolean =>
  error instanceof PushUnavailableError || isTimeout(error);

/**
 * Adapter do Expo Push (LC-U3-08): um envio por evento, timeout de 5 s e breaker próprio. Sem repetição na chamada:
 * quem repete é o outbox da U1 (até 10 tentativas com recuo). A resposta do ticket é lida na hora, e os recibos
 * do Expo não são consultados (R-PSH-07).
 */
export class ExpoPushSender implements PushSender {
  private readonly fetchImpl: typeof fetch;
  private readonly policy: IPolicy;

  constructor(private readonly options: ExpoPushSenderOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.policy = composePolicy({
      timeoutMs: options.timeoutMs ?? 5_000,
      breaker: createBreaker({
        threshold: options.breakerThreshold ?? 5,
        halfOpenAfterMs: options.halfOpenAfterMs ?? 60_000,
        countsAsFailure,
      }),
    });
  }

  async send(input: { token: string; message: PushMessage }): Promise<PushSendResult> {
    try {
      return await this.policy.execute(({ signal }) => this.post(input, signal));
    } catch (error) {
      if (error instanceof BrokenCircuitError) throw new PushCircuitOpenError();
      if (isTimeout(error)) throw new PushUnavailableError('push call timed out');
      throw error;
    }
  }

  private async post(
    input: { token: string; message: PushMessage },
    signal: AbortSignal,
  ): Promise<PushSendResult> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.options.url ?? EXPO_PUSH_URL, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          ...(this.options.accessToken ? { authorization: `Bearer ${this.options.accessToken}` } : {}),
        },
        body: JSON.stringify({
          to: input.token,
          title: input.message.title,
          body: input.message.body,
          data: input.message.data,
          sound: 'default',
        }),
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new PushUnavailableError('network error calling the push service');
    }
    if (response.status === 429 || response.status >= 500) {
      throw new PushUnavailableError(`push service error (HTTP ${response.status})`);
    }
    if (!response.ok)
      throw new PushDeliveryError(`push service rejected the request (HTTP ${response.status})`);
    return interpretTicket(await readJson(response));
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new PushDeliveryError('push service response is not JSON');
  }
}

/** A resposta de um envio único traz `data` como objeto (ou lista com um item). */
function interpretTicket(body: unknown): PushSendResult {
  const data = body !== null && typeof body === 'object' ? (body as { data?: unknown }).data : undefined;
  const ticket = (Array.isArray(data) ? data[0] : data) as
    { status?: unknown; details?: { error?: unknown } } | undefined;
  if (!ticket || typeof ticket !== 'object') throw new PushDeliveryError('push ticket missing');
  if (ticket.status === 'ok') return 'SENT';
  const reason = typeof ticket.details?.error === 'string' ? ticket.details.error : undefined;
  if (reason === 'DeviceNotRegistered') return 'DEVICE_NOT_REGISTERED';
  throw new PushDeliveryError('push ticket reported an error', reason);
}
