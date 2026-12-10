import type { ReactNode } from 'react';
import { ApiProvider } from './shared/api/ApiProvider';
import { QueryProvider } from './shared/query/QueryProvider';
import type { TokenStore } from './shared/secure-store';
import { SessionProvider } from './shared/session/SessionProvider';
import { ErrorBoundary } from './shared/ui/ErrorBoundary';

/** Providers da raiz. Os testes passam um armazenamento em memória e um `fetch` simulado. */
export function AppProviders({
  store,
  baseUrl,
  fetchImpl,
  children,
}: {
  store: TokenStore;
  baseUrl: string;
  fetchImpl?: typeof fetch;
  children: ReactNode;
}) {
  return (
    <ErrorBoundary>
      <QueryProvider>
        <SessionProvider store={store}>
          <ApiProvider baseUrl={baseUrl} store={store} fetchImpl={fetchImpl}>
            {children}
          </ApiProvider>
        </SessionProvider>
      </QueryProvider>
    </ErrorBoundary>
  );
}
