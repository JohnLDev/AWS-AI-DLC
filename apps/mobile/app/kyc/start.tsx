import { Text, View } from 'react-native';

/** Tela provisória: a validação de identidade (KYC-01) chega na U3. */
export default function KycStart() {
  return (
    <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 12 }} testID="kyc-start-screen">
      <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: '600', color: '#111' }}>
        Conta criada
      </Text>
      <Text style={{ fontSize: 16, color: '#111' }}>
        O próximo passo é validar sua identidade com foto do documento e selfie. Essa etapa chega na próxima
        versão do app.
      </Text>
    </View>
  );
}
