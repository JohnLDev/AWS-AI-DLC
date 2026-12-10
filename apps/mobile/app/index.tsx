import { Redirect, useRouter } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { resolveInitialRoute, useSession } from '../src/shared/session/SessionProvider';
import { WelcomeScreen } from '../src/shared/ui/WelcomeScreen';

/**
 * Rota inicial: boas-vindas, retomada do rascunho (CAD-05) ou conta. Até a U3 e a U4, a conta autenticada
 * vai para a tela provisória `kyc/start`.
 */
export default function Index() {
  const router = useRouter();
  const { status, hasDraft } = useSession();
  const route = resolveInitialRoute(status, hasDraft);

  if (route === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator accessibilityLabel="Carregando" testID="initial-loading-indicator" />
      </View>
    );
  }
  if (route === 'resume-draft') return <Redirect href="/onboarding/resume" />;
  if (route === 'account') return <Redirect href="/kyc/start" />;
  return (
    <WelcomeScreen
      onOpenAccount={() => router.push('/onboarding/personal-data')}
      onSignIn={() => router.push('/sign-in')}
    />
  );
}
