import type { ApiClient } from '../../shared/api/client';
import type { SessionTokens } from '../../shared/secure-store';

/** Contratos da API `/v1` da U4 (business-logic-model.md). */
export function authApi(client: ApiClient) {
  return {
    /** `POST /v1/auth/sessions`: pública. Devolve só os tokens. O destino vem de `GET /v1/accounts/me`. */
    login: (cpf: string, password: string) =>
      client.request<SessionTokens & { accessExpiresIn?: number }>('/v1/auth/sessions', {
        method: 'POST',
        body: { cpf, password },
        auth: 'none',
      }),
    logout: (refreshToken: string) =>
      client.request<void>('/v1/auth/sessions/current', {
        method: 'DELETE',
        body: { refreshToken },
        auth: 'session',
      }),
    getHome: () => client.request<{ firstName: string | null }>('/v1/home', { auth: 'session' }),
    removePushToken: () =>
      client.request<void>('/v1/push-tokens/current', { method: 'DELETE', auth: 'session' }),
  };
}

export type AuthApi = ReturnType<typeof authApi>;
