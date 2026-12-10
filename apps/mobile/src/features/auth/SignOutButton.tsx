import { Pressable, StyleSheet, Text } from 'react-native';
import { colors } from '../onboarding/ui';
import { useSignOut } from './useSignOut';

/** Botão "Sair" do canto da tela, nas telas da pessoa conectada (R-APP-07). O `testID` é `{tela}-sign-out-button`. */
export function SignOutButton({ screen }: { screen: string }) {
  const { signOut, busy } = useSignOut();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Sair"
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      onPress={() => void signOut()}
      testID={`${screen}-sign-out-button`}
      style={[styles.button, busy && styles.disabled]}
    >
      <Text style={styles.text}>Sair</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    alignItems: 'flex-end',
    paddingHorizontal: 4,
  },
  text: { color: colors.primary, fontSize: 16 },
  disabled: { opacity: 0.5 },
});
