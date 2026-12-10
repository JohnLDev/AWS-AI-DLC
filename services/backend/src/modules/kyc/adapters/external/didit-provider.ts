import { BrokenCircuitError } from 'cockatiel';
import type { IPolicy } from 'cockatiel';
import { composePolicy, createBreaker, isTimeout } from '../../../../platform/resilience/policies';
import type { CreatedProviderSession, KycProvider, ProviderDecision } from '../../application/ports';
import { outcomeFromDiditStatus } from '../../domain/provider-outcome';
import {
  ProviderAuthError,
  ProviderCircuitOpenError,
  ProviderUnavailableError,
  ProviderUnexpectedResponseError,
} from '../../domain/provider-errors';

export interface DiditProviderOptions {
  baseUrl: string;
  apiKey: string;
  workflowId: string;
  fetchImpl?: typeof fetch;
  /** Valores do NFR Design (seção 5). Configuráveis para os testes. */
  timeoutMs?: number;
  readRetries?: number;
  breakerThreshold?: number;
  halfOpenAfterMs?: number;
}

/** O que conta para o breaker: indisponibilidade, timeout e resposta inesperada. Credencial recusada não conta. */
const countsAsFailure = (error: unknown): boolean =>
  error instanceof ProviderUnavailableError ||
  error instanceof ProviderUnexpectedResponseError ||
  isTimeout(error);

const retryable = (error: unknown): boolean => error instanceof ProviderUnavailableError || isTimeout(error);

/**
 * Adapter da Didit (LC-U3-05): criar a sessão (`POST /v3/session/`) e ler a decisão
 * (`GET /v3/session/{id}/decision/`). Cada processo tem o próprio breaker, compartilhado pelas duas chamadas.
 * A chave de API só sai no cabeçalho `x-api-key` e nunca aparece em erros nem em logs.
 */
export class DiditKycProvider implements KycProvider {
  private readonly fetchImpl: typeof fetch;
  private readonly createPolicy: IPolicy;
  private readonly readPolicy: IPolicy;

  constructor(private readonly options: DiditProviderOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? 8_000;
    const breaker = createBreaker({
      threshold: options.breakerThreshold ?? 5,
      halfOpenAfterMs: options.halfOpenAfterMs ?? 30_000,
      countsAsFailure,
    });
    // Criar sessão não é idempotente: sem repetição. Ler a decisão repete até 2 vezes.
    this.createPolicy = composePolicy({ timeoutMs, breaker });
    this.readPolicy = composePolicy({
      timeoutMs,
      breaker,
      retries: { attempts: options.readRetries ?? 2, retryWhen: retryable },
    });
  }

  async createSession(input: { accountId: string }): Promise<CreatedProviderSession> {
    const body = await this.call(this.createPolicy, 'POST', '/v3/session/', {
      workflow_id: this.options.workflowId,
      vendor_data: input.accountId,
    });
    const sessionId = stringField(body, 'session_id');
    const sessionToken = stringField(body, 'session_token');
    if (!sessionId || !sessionToken) {
      throw new ProviderUnexpectedResponseError(
        'create session response without session_id or session_token',
      );
    }
    return { providerSessionId: sessionId, sessionToken, provider: 'didit' };
  }

  async getDecision(input: { providerSessionId: string; sdkFinished: boolean }): Promise<ProviderDecision> {
    const path = `/v3/session/${encodeURIComponent(input.providerSessionId)}/decision/`;
    const body = await this.call(this.readPolicy, 'GET', path);
    const status = stringField(body, 'status');
    if (!status) throw new ProviderUnexpectedResponseError('decision response without status');
    return { outcome: outcomeFromDiditStatus(status), providerStatus: status };
  }

  private async call(
    policy: IPolicy,
    method: 'GET' | 'POST',
    path: string,
    payload?: unknown,
  ): Promise<unknown> {
    try {
      return await policy.execute(async ({ signal }) => {
        let response: Response;
        try {
          response = await this.fetchImpl(`${this.options.baseUrl}${path}`, {
            method,
            headers: {
              accept: 'application/json',
              'x-api-key': this.options.apiKey,
              ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
            },
            body: payload === undefined ? undefined : JSON.stringify(payload),
            signal,
          });
        } catch (error) {
          if (signal.aborted) throw error;
          throw new ProviderUnavailableError('network error calling the provider');
        }
        return this.readResponse(response);
      });
    } catch (error) {
      if (error instanceof BrokenCircuitError) throw new ProviderCircuitOpenError();
      if (isTimeout(error)) throw new ProviderUnavailableError('provider call timed out');
      throw error;
    }
  }

  private async readResponse(response: Response): Promise<unknown> {
    if (response.status === 401 || response.status === 402 || response.status === 403) {
      throw new ProviderAuthError(response.status);
    }
    if (response.status === 429) {
      throw new ProviderUnavailableError('provider rate limit', retryAfterSeconds(response));
    }
    if (response.status >= 500)
      throw new ProviderUnavailableError(`provider error (HTTP ${response.status})`);
    if (!response.ok) throw new ProviderUnexpectedResponseError(`unexpected HTTP ${response.status}`);
    try {
      return await response.json();
    } catch {
      throw new ProviderUnexpectedResponseError('response body is not JSON');
    }
  }
}

function stringField(body: unknown, name: string): string | undefined {
  if (body === null || typeof body !== 'object') return undefined;
  const value = (body as Record<string, unknown>)[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function retryAfterSeconds(response: Response): number | undefined {
  const raw = response.headers.get('retry-after');
  if (!raw || !/^\d{1,6}$/.test(raw.trim())) return undefined;
  return Number(raw.trim());
}
