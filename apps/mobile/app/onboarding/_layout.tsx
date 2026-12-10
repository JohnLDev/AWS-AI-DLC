import { Stack } from 'expo-router';
import { OnboardingProvider } from '../../src/features/onboarding/OnboardingProvider';

/** Fluxo do cadastro (U2). O provider guarda o rascunho e a senha em memória enquanto o fluxo está aberto. */
export default function OnboardingLayout() {
  return (
    <OnboardingProvider>
      <Stack screenOptions={{ headerShown: false }} />
    </OnboardingProvider>
  );
}
