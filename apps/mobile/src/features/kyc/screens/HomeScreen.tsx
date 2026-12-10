import { Text } from 'react-native';
import { StepScreen, styles } from '../../onboarding/ui';
import { AccountGate } from '../AccountGate';

/** `HOME`: boas-vindas provisória. A U4 completa o acesso. */
export function HomeScreen() {
  return (
    <AccountGate screen="home" expected="/home">
      {() => (
        <StepScreen screen="home" title="Bem-vinda" showBack={false}>
          <Text style={styles.body}>Sua conta foi aprovada.</Text>
        </StepScreen>
      )}
    </AccountGate>
  );
}
