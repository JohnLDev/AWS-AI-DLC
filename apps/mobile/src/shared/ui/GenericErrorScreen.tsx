import { Pressable, StyleSheet, Text, View } from 'react-native';
import { GENERIC_ERROR_MESSAGE } from '../errors/messages';

export function GenericErrorScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={styles.container} testID="generic-error-screen">
      <Text accessibilityRole="header" style={styles.title}>
        {GENERIC_ERROR_MESSAGE}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Tentar novamente"
        testID="generic-error-retry-button"
        onPress={onRetry}
        style={styles.button}
      >
        <Text style={styles.buttonText}>Tentar novamente</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  title: { fontSize: 18, textAlign: 'center', marginBottom: 16, color: '#111' },
  button: {
    backgroundColor: '#0B57D0',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 8,
    minHeight: 44,
  },
  buttonText: { color: '#FFFFFF', fontSize: 16 },
});
