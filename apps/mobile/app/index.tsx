import { ActivityIndicator, Text, View } from 'react-native';
import { resolveInitialRoute, useSession } from '../src/shared/session/SessionProvider';
import { WelcomeScreen } from '../src/shared/ui/WelcomeScreen';

/**
 * Rota inicial. As telas de rascunho (U2, CAD-05) e de conta (U3/U4) entram nas próximas unidades;
 * até lá, esses estados mostram um aviso.
 */
export default function Index() {
  const { status, hasDraft } = useSession();
  const route = resolveInitialRoute(status, hasDraft);

  if (route === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator accessibilityLabel="Carregando" testID="initial-loading-indicator" />
      </View>
    );
  }
  if (route === 'welcome') return <WelcomeScreen />;
  return (
    <View
      style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}
      testID={`initial-${route}`}
    >
      <Text>Em construção</Text>
    </View>
  );
}
