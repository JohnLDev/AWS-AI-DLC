import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { useOnboarding, useSubmit } from '../OnboardingProvider';
import { routeForStep } from '../steps';
import { ErrorText, Loading, PrimaryButton, SecondaryButton, StepScreen, styles } from '../ui';

/** Retomada do rascunho ao abrir o app (CAD-05). */
export function ResumeScreen() {
  const router = useRouter();
  const { draft, draftLoading, restart } = useOnboarding();
  const { busy, error, submit } = useSubmit();
  const [confirming, setConfirming] = useState(false);

  if (draftLoading || !draft) return <Loading testID="resume-loading-indicator" />;

  const onRestart = () =>
    submit(async () => {
      await restart();
      router.replace('/onboarding/personal-data');
    });

  return (
    <StepScreen screen="resume" title="Você tem um cadastro em andamento" showBack={false}>
      <Text style={styles.body}>Continue de onde parou ou comece de novo.</Text>
      <PrimaryButton
        label="Continuar cadastro"
        testID="resume-continue-button"
        onPress={() => router.replace(routeForStep(draft.step))}
      />
      {confirming ? (
        <>
          <Text style={styles.body} testID="resume-restart-confirm-text">
            Os dados informados serão apagados. Deseja recomeçar?
          </Text>
          <PrimaryButton
            label="Sim, recomeçar"
            testID="resume-restart-confirm-button"
            busy={busy}
            onPress={() => void onRestart()}
          />
          <SecondaryButton
            label="Cancelar"
            testID="resume-restart-cancel-button"
            onPress={() => setConfirming(false)}
          />
        </>
      ) : (
        <SecondaryButton
          label="Recomeçar cadastro"
          testID="resume-restart-button"
          onPress={() => setConfirming(true)}
        />
      )}
      {error ? <ErrorText testID="resume-error" message={error.message} /> : null}
    </StepScreen>
  );
}
