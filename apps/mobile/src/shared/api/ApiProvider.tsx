import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { TokenStore } from '../secure-store';
import { useSession } from '../session/SessionProvider';
import { createApiClient, type ApiClient } from './client';

const ApiContext = createContext<ApiClient | null>(null);

/** Disponibiliza o cliente HTTP. Se a renovação da sessão falhar, o estado da sessão volta a anônimo. */
export function ApiProvider({
  baseUrl,
  store,
  fetchImpl,
  children,
}: {
  baseUrl: string;
  store: TokenStore;
  fetchImpl?: typeof fetch;
  children: ReactNode;
}) {
  const { expireSession } = useSession();
  const client = useMemo(
    () =>
      createApiClient({
        baseUrl,
        tokenStore: store,
        fetchImpl,
        onSessionExpired: () => void expireSession(),
      }),
    [baseUrl, store, fetchImpl, expireSession],
  );
  return <ApiContext.Provider value={client}>{children}</ApiContext.Provider>;
}

export function useApiClient(): ApiClient {
  const client = useContext(ApiContext);
  if (!client) throw new Error('useApiClient must be used inside ApiProvider');
  return client;
}
