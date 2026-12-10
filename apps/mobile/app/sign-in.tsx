import { Text, View } from 'react-native';

/** Tela provisória: o login com CPF e senha (AUT-01) chega na U4. */
export default function SignIn() {
  return (
    <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 12 }} testID="sign-in-screen">
      <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: '600', color: '#111' }}>
        Entrar
      </Text>
      <Text style={{ fontSize: 16, color: '#111' }}>
        O login com CPF e senha chega na próxima versão do app.
      </Text>
    </View>
  );
}
