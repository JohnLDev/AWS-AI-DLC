import { useQuery } from '@tanstack/react-query';
import type { AccountView } from '@kyc/shared';
import { useSession } from '../../shared/session/SessionProvider';
import { ACCOUNT_QUERY_KEY, useKyc } from './KycProvider';

export const ACCOUNT_STALE_MS = 5_000;
export const WAITING_POLL_INTERVAL_MS = 5_000;
/** R-APP-03: depois de 3 minutos o app para de consultar sozinho. */
export const WAITING_POLL_LIMIT_MS = 180_000;

/**
 * Consulta da conta (`GET /v1/accounts/me`). Com `pollUntil`, consulta a cada 5 s até esse instante (tela de espera).
 * Ao voltar ao primeiro plano a consulta é refeita pelo `focusManager` do TanStack, ligado ao `AppState`.
 */
export function useAccount(options: { pollUntil?: number } = {}) {
  const { api } = useKyc();
  const { status } = useSession();
  return useQuery<AccountView>({
    enabled: status === 'authenticated',
    queryKey: ACCOUNT_QUERY_KEY,
    queryFn: api.getAccount,
    staleTime: ACCOUNT_STALE_MS,
    refetchInterval:
      options.pollUntil === undefined
        ? false
        : () => (Date.now() < (options.pollUntil as number) ? WAITING_POLL_INTERVAL_MS : false),
  });
}
