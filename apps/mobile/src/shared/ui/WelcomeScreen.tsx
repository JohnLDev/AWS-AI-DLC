import { Pressable, StyleSheet, Text, View } from 'react-native';

interface Props {
  onOpenAccount?: () => void;
  onSignIn?: () => void;
}

/** Boas-vindas. As ações levam às telas de cadastro (U2) e de login (U4). */
export function WelcomeScreen({ onOpenAccount, onSignIn }: Props) {
  return (
    <View style={styles.container} testID="welcome-screen">
      <Text accessibilityRole="header" style={styles.title}>
        Abra sua conta pelo celular
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Abrir conta"
        accessibilityState={{ disabled: !onOpenAccount }}
        disabled={!onOpenAccount}
        testID="welcome-open-account-button"
        onPress={onOpenAccount}
        style={[styles.button, !onOpenAccount && styles.disabled]}
      >
        <Text style={styles.buttonText}>Abrir conta</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Já tenho conta"
        accessibilityState={{ disabled: !onSignIn }}
        disabled={!onSignIn}
        testID="welcome-sign-in-button"
        onPress={onSignIn}
        style={[styles.secondary, !onSignIn && styles.disabled]}
      >
        <Text style={styles.secondaryText}>Já tenho conta</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', padding: 24, gap: 12 },
  title: { fontSize: 24, fontWeight: '600', marginBottom: 24, color: '#111' },
  button: { backgroundColor: '#0B57D0', padding: 14, borderRadius: 8, alignItems: 'center', minHeight: 44 },
  buttonText: { color: '#FFFFFF', fontSize: 16 },
  secondary: {
    padding: 14,
    borderRadius: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#0B57D0',
    minHeight: 44,
  },
  secondaryText: { color: '#0B57D0', fontSize: 16 },
  disabled: { opacity: 0.5 },
});
