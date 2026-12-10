import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Text } from 'react-native';
import type { AccountView } from '@kyc/shared';
import { ErrorText, PrimaryButton, StepScreen, styles } from '../../onboarding/ui';
import { SignOutButton } from '../../auth/SignOutButton';
import { AccountGate } from '../AccountGate';
import { ACCOUNT_QUERY_KEY, useKyc } from '../KycProvider';
import { formatDate, kycErrorInfo } from '../messages';
import { routeForNextStep } from '../routes';

/** `DECLINED_*`: sem o motivo da recusa (R-DAT-02). Mostra a data de nova tentativa, o botão ou o texto final. */
export function DeclinedScreen() {
  return (
    <AccountGate screen="kyc-declined" expected="/kyc/declined">
      {(account) => <DeclinedContent account={account} />}
    </AccountGate>
  );
}

function DeclinedContent({ account }: { account: AccountView }) {
  const { api } = useKyc();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);

  const retry = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.requestRetry();
      queryClient.setQueryData(ACCOUNT_QUERY_KEY, updated);
      router.replace(routeForNextStep(updated.nextStep));
    } catch (caught) {
      const info = kycErrorInfo(caught);
      if (
        info.code === 'RETRY_TOO_EARLY' ||
        info.code === 'RETRY_LIMIT_REACHED' ||
        info.code === 'NOT_DECLINED'
      ) {
        // O relógio do aparelho pode estar adiantado: vale a data do servidor.
        await queryClient.invalidateQueries({ queryKey: ACCOUNT_QUERY_KEY });
      }
      setError(info.message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <StepScreen
      screen="kyc-declined"
      headerAction={<SignOutButton screen="kyc-declined" />}
      title="Não foi possível aprovar sua conta"
      showBack={false}
    >
      {account.nextStep === 'DECLINED_RETRY_LATER' && account.retryAvailableAt ? (
        <Text style={styles.body} testID="kyc-declined-retry-date-text">
          {`Você poderá tentar de novo a partir de ${formatDate(account.retryAvailableAt)}.`}
        </Text>
      ) : null}
      {account.nextStep === 'DECLINED_FINAL' ? (
        <Text style={styles.body} testID="kyc-declined-final-text">
          A negação é definitiva. Procure o atendimento.
        </Text>
      ) : null}
      {account.nextStep === 'DECLINED_CAN_RETRY' ? (
        <PrimaryButton
          label="Tentar de novo"
          testID="kyc-declined-retry-button"
          busy={busy}
          onPress={() => void retry()}
        />
      ) : null}
      {error ? <ErrorText testID="kyc-declined-error" message={error} /> : null}
    </StepScreen>
  );
}
