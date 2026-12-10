import { Redirect } from 'expo-router';
import type { ReactNode } from 'react';
import type { AccountView } from '@kyc/shared';
import { useSession } from '../../shared/session/SessionProvider';
import { ErrorText, Loading, PrimaryButton, StepScreen } from '../onboarding/ui';
import { kycErrorInfo } from './messages';
import { routeForNextStep, type KycRoute } from './routes';
import { useAccount } from './useAccount';

/**
 * Consulta a conta e leva a pessoa à rota certa do `nextStep`. Uma tela aberta fora do passo da conta (por exemplo,
 * `/home` com a conta negada) redireciona. Sem `expected`, só redireciona (rota inicial).
 */
export function AccountGate({
  screen,
  expected,
  pollUntil,
  children,
}: {
  screen: string;
  expected?: KycRoute;
  pollUntil?: number;
  children?: (account: AccountView) => ReactNode;
}) {
  const { status, expiredReason } = useSession();
  const query = useAccount({ pollUntil });
  // Sem sessão não há conta: volta à rota inicial, que decide entre boas-vindas e rascunho.
  // Sessão vencida (renovação recusada) volta ao login com o aviso (R-APP-05).
  if (status === 'anonymous') return <Redirect href={expiredReason ? '/sign-in' : '/'} />;
  if (query.isPending) return <Loading testID={`${screen}-loading-indicator`} />;
  if (!query.data) {
    return (
      <StepScreen screen={`${screen}-load`} title="Não foi possível carregar" showBack={false}>
        <ErrorText testID={`${screen}-load-error`} message={kycErrorInfo(query.error).message} />
        <PrimaryButton
          label="Tentar de novo"
          testID={`${screen}-load-retry-button`}
          busy={query.isFetching}
          onPress={() => void query.refetch()}
        />
      </StepScreen>
    );
  }
  const target = routeForNextStep(query.data.nextStep);
  if (expected === undefined || target !== expected) return <Redirect href={target} />;
  return <>{children?.(query.data)}</>;
}
