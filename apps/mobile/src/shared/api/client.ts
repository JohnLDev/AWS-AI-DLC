import type { SessionTokens, TokenStore } from '../secure-store';
import { ApiProblemError, NetworkError, TimeoutError, isApiProblem } from './problem';

export const DEFAULT_TIMEOUT_MS = 15_000;
export const REFRESH_PATH = '/v1/auth/sessions/refresh';
export const LOGIN_PATH = '/v1/auth/sessions';
export const CORRELATION_HEADER = 'x-correlation-id';
export const DRAFT_TOKEN_HEADER = 'x-registration-token';

export type AuthMode = 'none' | 'session' | 'draft';

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  auth?: AuthMode;
}

export interface ApiClientOptions {
  baseUrl: string;
  tokenStore: TokenStore;
  onSessionExpired: () => void;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  generateId?: () => string;
}

function randomId(): string {
  return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () =>
    Math.floor(Math.random() * 16).toString(16),
  );
}

/**
 * Cliente HTTP do app (M5, fluxo F7 e regra R9 da U1):
 * - em 401 numa rota com sessão, tenta UMA renovação e repete a chamada uma vez;
 * - chamadas simultâneas esperam a mesma renovação;
 * - se a renovação falhar, apaga os tokens e leva ao login;
 * - nunca renova durante o login nem durante a própria renovação.
 */
export function createApiClient(options: ApiClientOptions) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const generateId = options.generateId ?? randomId;
  let refreshInFlight: Promise<SessionTokens | null> | null = null;

  async function send(
    path: string,
    init: RequestOptions,
    headers: Record<string, string>,
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(`${options.baseUrl}${path}`, {
        method: init.method ?? 'GET',
        headers: { accept: 'application/json', [CORRELATION_HEADER]: generateId(), ...headers },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) throw new TimeoutError('request timed out');
      throw new NetworkError(error instanceof Error ? error.message : 'network error');
    } finally {
      clearTimeout(timer);
    }
  }

  async function parse<T>(response: Response): Promise<T> {
    const text = await response.text();
    const data: unknown = text ? JSON.parse(text) : undefined;
    if (!response.ok) {
      if (isApiProblem(data)) throw new ApiProblemError(data);
      throw new ApiProblemError({
        type: 'about:blank',
        title: 'Error',
        status: response.status,
        detail: '',
        instance: '',
        code: 'UNEXPECTED_RESPONSE',
      });
    }
    return data as T;
  }

  async function authHeaders(auth: AuthMode): Promise<Record<string, string>> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (auth === 'session') {
      const session = await options.tokenStore.getSession();
      if (session) headers.authorization = `Bearer ${session.accessToken}`;
    } else if (auth === 'draft') {
      const draftToken = await options.tokenStore.getDraftToken();
      if (draftToken) headers[DRAFT_TOKEN_HEADER] = draftToken;
    }
    return headers;
  }

  async function refreshSession(): Promise<SessionTokens | null> {
    if (!refreshInFlight) {
      refreshInFlight = (async () => {
        const session = await options.tokenStore.getSession();
        if (!session) return null;
        try {
          const response = await send(
            REFRESH_PATH,
            { method: 'POST', body: { refreshToken: session.refreshToken } },
            { 'content-type': 'application/json' },
          );
          const tokens = await parse<SessionTokens>(response);
          await options.tokenStore.setSession(tokens);
          return tokens;
        } catch {
          return null;
        }
      })().finally(() => {
        refreshInFlight = null;
      });
    }
    return refreshInFlight;
  }

  async function request<T>(path: string, init: RequestOptions = {}): Promise<T> {
    const auth = init.auth ?? 'none';
    const response = await send(path, init, await authHeaders(auth));
    const canRefresh = auth === 'session' && path !== REFRESH_PATH && path !== LOGIN_PATH;
    if (response.status === 401 && canRefresh) {
      const tokens = await refreshSession();
      if (!tokens) {
        await options.tokenStore.clearSession();
        options.onSessionExpired();
        return parse<T>(response);
      }
      return parse<T>(await send(path, init, await authHeaders(auth)));
    }
    return parse<T>(response);
  }

  return { request };
}

export type ApiClient = ReturnType<typeof createApiClient>;
