import type { ReactNode } from 'react';
import type { KycAdapters } from './features/kyc/adapters';
import { SignInPrefillProvider } from './features/auth/SignInPrefill';
import { KycProvider } from './features/kyc/KycProvider';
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
  kycAdapters,
  children,
}: {
  store: TokenStore;
  baseUrl: string;
  fetchImpl?: typeof fetch;
  /** Adapters nativos do KYC (SDK, câmera e push). Os testes passam adapters falsos. */
  kycAdapters: KycAdapters;
  children: ReactNode;
}) {
  return (
    <ErrorBoundary>
      <QueryProvider>
        <SessionProvider store={store}>
          <ApiProvider baseUrl={baseUrl} store={store} fetchImpl={fetchImpl}>
            <SignInPrefillProvider>
              <KycProvider adapters={kycAdapters}>{children}</KycProvider>
            </SignInPrefillProvider>
          </ApiProvider>
        </SessionProvider>
      </QueryProvider>
    </ErrorBoundary>
  );
}
