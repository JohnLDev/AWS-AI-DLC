import { Text } from 'react-native';
import { StepScreen, styles } from '../../onboarding/ui';
import { SignOutButton } from '../../auth/SignOutButton';
import { AccountGate } from '../AccountGate';

/** `IN_REVIEW`: a conta está em análise. A consulta é refeita ao voltar ao primeiro plano. */
export function InReviewScreen() {
  return (
    <AccountGate screen="kyc-in-review" expected="/kyc/in-review">
      {() => (
        <StepScreen
          screen="kyc-in-review"
          headerAction={<SignOutButton screen="kyc-in-review" />}
          title="Seu cadastro está em análise"
          showBack={false}
        >
          <Text style={styles.body}>Avisaremos você quando houver resultado.</Text>
        </StepScreen>
      )}
    </AccountGate>
  );
}
