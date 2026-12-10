import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Text } from 'react-native';
import { useApiClient } from '../../../shared/api/ApiProvider';
import { ApiProblemError } from '../../../shared/api/problem';
import { authApi } from '../../auth/api';
import { SignOutButton } from '../../auth/SignOutButton';
import { Loading, StepScreen, styles } from '../../onboarding/ui';
import { AccountGate } from '../AccountGate';
import { ACCOUNT_QUERY_KEY } from '../KycProvider';

export const HOME_QUERY_KEY = ['home'] as const;

/** `HOME` (AUT-06): boas-vindas com o primeiro nome. Conta não aprovada é levada à tela do status (R-HOM-02). */
export function HomeScreen() {
  return (
    <AccountGate screen="home" expected="/home">
      {() => <HomeContent />}
    </AccountGate>
  );
}

function HomeContent() {
  const client = useApiClient();
  const api = useRef(authApi(client)).current;
  const queryClient = useQueryClient();
  const router = useRouter();
  const query = useQuery({ queryKey: HOME_QUERY_KEY, queryFn: api.getHome, retry: false, staleTime: 30_000 });
  const notApproved = query.error instanceof ApiProblemError && query.error.code === 'ACCOUNT_NOT_APPROVED';

  useEffect(() => {
    if (!notApproved) return;
    // A conta mudou de status depois da consulta: refaz a conta e deixa a rota inicial escolher a tela.
    void queryClient.invalidateQueries({ queryKey: ACCOUNT_QUERY_KEY });
    router.replace('/');
  }, [notApproved, queryClient, router]);

  if (query.isPending || notApproved) return <Loading testID="home-name-loading-indicator" />;
  const name = query.data?.firstName;
  return (
    <StepScreen
      screen="home"
      title={name ? `Bem-vinda, ${name}` : 'Bem-vinda'}
      titleTestID="home-first-name-text"
      showBack={false}
      headerAction={<SignOutButton screen="home" />}
    >
      <Text style={styles.body}>Sua conta foi aprovada.</Text>
    </StepScreen>
  );
}
