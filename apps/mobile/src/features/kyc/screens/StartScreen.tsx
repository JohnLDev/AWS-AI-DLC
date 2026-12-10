import { Text } from 'react-native';
import { ErrorText, PrimaryButton, SecondaryButton, StepScreen, styles } from '../../onboarding/ui';
import { SignOutButton } from '../../auth/SignOutButton';
import { AccountGate } from '../AccountGate';
import { useKyc } from '../KycProvider';
import { CAMERA_DENIED_MESSAGE } from '../messages';
import { useStartVerification } from '../useStartVerification';

/** `START_KYC`: explica o fluxo e abre o SDK de verificação (KYC-01 e KYC-02). */
export function StartScreen() {
  return (
    <AccountGate screen="kyc-start" expected="/kyc/start">
      {() => <StartContent />}
    </AccountGate>
  );
}

function StartContent() {
  const { adapters } = useKyc();
  const { busy, error, cameraDenied, start } = useStartVerification();
  return (
    <StepScreen
      screen="kyc-start"
      headerAction={<SignOutButton screen="kyc-start" />}
      title="Validar sua identidade"
      showBack={false}
    >
      <Text style={styles.body}>
        Para continuar, precisamos validar sua identidade com a foto de um documento com foto e uma selfie.
      </Text>
      <Text style={styles.muted}>
        O app vai pedir acesso à câmera e, se você quiser, às notificações para avisar quando houver
        resultado.
      </Text>
      {cameraDenied ? (
        <>
          <ErrorText testID="kyc-start-camera-denied-text" message={CAMERA_DENIED_MESSAGE} />
          <SecondaryButton
            label="Abrir configurações"
            testID="kyc-start-settings-button"
            onPress={() => void adapters.settings.openSettings()}
          />
        </>
      ) : null}
      {error ? <ErrorText testID="kyc-start-error" message={error} /> : null}
      <PrimaryButton
        label="Validar identidade"
        testID="kyc-start-button"
        busy={busy}
        onPress={() => void start()}
      />
    </StepScreen>
  );
}
