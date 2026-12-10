import { Stack } from 'expo-router';
import { AppProviders } from '../src/AppProviders';
import { realKycAdapters } from '../src/features/kyc/real-adapters';
import { apiBaseUrl } from '../src/shared/config';
import { secureTokenStore } from '../src/shared/secure-store';

export default function RootLayout() {
  return (
    <AppProviders store={secureTokenStore} baseUrl={apiBaseUrl()} kycAdapters={realKycAdapters}>
      <Stack screenOptions={{ headerShown: false }} />
    </AppProviders>
  );
}
