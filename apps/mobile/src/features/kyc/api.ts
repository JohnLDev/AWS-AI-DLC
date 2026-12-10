import type { AccountView } from '@kyc/shared';
import type { ApiClient } from '../../shared/api/client';

/** Contratos da API `/v1` da U3 (business-logic-model.md). Todas as chamadas usam a sessão da pessoa. */
export interface KycSessionCreated {
  sessionToken: string;
  provider: 'didit' | 'mock';
}

export type PushPlatformName = 'ios' | 'android';

const auth = { auth: 'session' as const };

export function kycApi(client: ApiClient) {
  return {
    getAccount: () => client.request<AccountView>('/v1/accounts/me', auth),
    startSession: () =>
      client.request<KycSessionCreated>('/v1/kyc/sessions', { ...auth, method: 'POST', body: {} }),
    notifySdkCompleted: (sdkResult?: string) =>
      client.request<void>('/v1/kyc/sessions/current/sdk-completions', {
        ...auth,
        method: 'POST',
        body: sdkResult ? { sdkResult } : {},
      }),
    requestRetry: () =>
      client.request<AccountView>('/v1/accounts/me/kyc-retries', { ...auth, method: 'POST', body: {} }),
    registerPushToken: (token: string, platform: PushPlatformName) =>
      client.request<void>('/v1/push-tokens/current', { ...auth, method: 'PUT', body: { token, platform } }),
  };
}

export type KycApi = ReturnType<typeof kycApi>;
