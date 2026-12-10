import { Stack } from 'expo-router';

/** Pilha do KYC. Cada tela consulta a conta e redireciona se estiver fora do `nextStep`. */
export default function KycLayout() {
  return <Stack screenOptions={{ headerShown: false, gestureEnabled: false }} />;
}
