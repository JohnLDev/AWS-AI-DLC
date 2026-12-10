import { Stack } from 'expo-router';
import { QueryProvider } from '../src/shared/query/QueryProvider';
import { SessionProvider } from '../src/shared/session/SessionProvider';
import { secureTokenStore } from '../src/shared/secure-store';
import { ErrorBoundary } from '../src/shared/ui/ErrorBoundary';

export default function RootLayout() {
  return (
    <ErrorBoundary>
      <QueryProvider>
        <SessionProvider store={secureTokenStore}>
          <Stack screenOptions={{ headerShown: false }} />
        </SessionProvider>
      </QueryProvider>
    </ErrorBoundary>
  );
}
