import { Redirect, useRouter } from 'expo-router';
import { AccountGate } from '../src/features/kyc/AccountGate';
import { ActivityIndicator, View } from 'react-native';
import { resolveInitialRoute, useSession } from '../src/shared/session/SessionProvider';
import { WelcomeScreen } from '../src/shared/ui/WelcomeScreen';

/**
 * Rota inicial: boas-vindas, retomada do rascunho (CAD-05) ou conta. A conta autenticada consulta
 * `GET /v1/accounts/me` e segue pelo `nextStep` (U3).
 */
export default function Index() {
  const router = useRouter();
  const { status, hasDraft, expiredReason } = useSession();
  // Sessão vencida (renovação recusada): volta ao login com o aviso (R-APP-05).
  if (status === 'anonymous' && expiredReason) return <Redirect href="/sign-in" />;
  const route = resolveInitialRoute(status, hasDraft);

  if (route === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator accessibilityLabel="Carregando" testID="initial-loading-indicator" />
      </View>
    );
  }
  if (route === 'resume-draft') return <Redirect href="/onboarding/resume" />;
  if (route === 'account') return <AccountGate screen="index" />;
  return (
    <WelcomeScreen
      onOpenAccount={() => router.push('/onboarding/personal-data')}
      onSignIn={() => router.push('/sign-in')}
    />
  );
}
