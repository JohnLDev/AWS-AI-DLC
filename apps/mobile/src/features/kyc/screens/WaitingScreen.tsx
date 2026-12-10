import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { ErrorText, PrimaryButton, StepScreen, styles } from '../../onboarding/ui';
import { SignOutButton } from '../../auth/SignOutButton';
import { AccountGate } from '../AccountGate';
import { useKyc } from '../KycProvider';
import { WAITING_POLL_LIMIT_MS } from '../useAccount';
import { useStartVerification } from '../useStartVerification';

/** `WAIT_RESULT`: espera o resultado (R-APP-03). Depois de 3 minutos a consulta automática para. */
export function WaitingScreen() {
  const [window, setWindow] = useState(() => Date.now() + WAITING_POLL_LIMIT_MS);
  return (
    <AccountGate screen="kyc-waiting" expected="/kyc/waiting" pollUntil={window}>
      {(account) => (
        <WaitingContent
          resultDelayed={account.resultDelayed}
          windowEnd={window}
          onRestarted={() => setWindow(Date.now() + WAITING_POLL_LIMIT_MS)}
        />
      )}
    </AccountGate>
  );
}

function WaitingContent({
  resultDelayed,
  windowEnd,
  onRestarted,
}: {
  resultDelayed: boolean;
  windowEnd: number;
  onRestarted: () => void;
}) {
  const { pushRegistered } = useKyc();
  const [expired, setExpired] = useState(() => Date.now() >= windowEnd);
  const { busy, error, cameraDenied, start } = useStartVerification({ onDone: onRestarted });

  useEffect(() => {
    setExpired(Date.now() >= windowEnd);
    const left = windowEnd - Date.now();
    if (left <= 0) return undefined;
    const timer = setTimeout(() => setExpired(true), left);
    return () => clearTimeout(timer);
  }, [windowEnd]);

  return (
    <StepScreen
      screen="kyc-waiting"
      headerAction={<SignOutButton screen="kyc-waiting" />}
      title="Aguardando o resultado"
      showBack={false}
    >
      <Text style={styles.body}>Estamos validando sua identidade. Isso pode levar alguns minutos.</Text>
      {expired && !resultDelayed ? (
        <Text style={styles.body} testID="kyc-waiting-later-text">
          {pushRegistered
            ? 'Avisaremos você quando houver resultado. Pode fechar o app.'
            : 'Volte mais tarde para ver o resultado.'}
        </Text>
      ) : null}
      {resultDelayed ? (
        <>
          <Text accessibilityRole="alert" style={styles.body} testID="kyc-waiting-delayed-text">
            A validação está demorando. Você pode validar de novo.
          </Text>
          {cameraDenied ? (
            <ErrorText
              testID="kyc-waiting-camera-denied-text"
              message="Permita o uso da câmera nas configurações."
            />
          ) : null}
          {error ? <ErrorText testID="kyc-waiting-error" message={error} /> : null}
          <PrimaryButton
            label="Validar de novo"
            testID="kyc-waiting-restart-button"
            busy={busy}
            onPress={() => void start()}
          />
        </>
      ) : null}
    </StepScreen>
  );
}
