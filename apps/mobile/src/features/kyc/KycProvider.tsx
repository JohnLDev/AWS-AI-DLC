import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApiClient } from '../../shared/api/ApiProvider';
import { useSession } from '../../shared/session/SessionProvider';
import type { KycAdapters } from './adapters';
import { kycApi, type KycApi } from './api';
import { ensurePushRegistration } from './push';

export const ACCOUNT_QUERY_KEY = ['account', 'me'] as const;

export interface KycState {
  api: KycApi;
  adapters: KycAdapters;
  /** Verdadeiro quando o token de push já foi registrado neste uso do app. */
  pushRegistered: boolean;
  /** Registra o token. Com `askPermission`, o pedido do sistema é feito antes (tela de início). */
  registerPush(options: { askPermission: boolean }): Promise<boolean>;
}

const KycContext = createContext<KycState | null>(null);

/**
 * Cliente da API do KYC, adapters nativos e ciclo de vida do push (frontend-components.md, M7 e M8):
 * registra o token em toda abertura autenticada com a permissão concedida, acompanha a troca do token do sistema e,
 * ao tocar na notificação, refaz a consulta da conta e volta à rota inicial, que navega pelo `nextStep`.
 */
export function KycProvider({ adapters, children }: { adapters: KycAdapters; children: ReactNode }) {
  const client = useApiClient();
  const api = useMemo(() => kycApi(client), [client]);
  const { status } = useSession();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [pushRegistered, setPushRegistered] = useState(false);
  const authenticated = status === 'authenticated';

  const registerPush = useCallback(
    async (options: { askPermission: boolean }) => {
      const ok = await ensurePushRegistration(adapters.push, api, options);
      if (ok) setPushRegistered(true);
      return ok;
    },
    [adapters, api],
  );

  useEffect(() => {
    adapters.push.configureForeground();
  }, [adapters]);

  useEffect(() => {
    if (!authenticated) {
      setPushRegistered(false);
      // Outra pessoa pode entrar neste aparelho: nada da conta anterior fica no cache.
      if (status === 'anonymous') queryClient.removeQueries({ queryKey: ACCOUNT_QUERY_KEY });
      return undefined;
    }
    void registerPush({ askPermission: false });
    const stopToken = adapters.push.onTokenChanged(() => void registerPush({ askPermission: false }));
    const stopTap = adapters.push.onNotificationOpened(() => {
      void queryClient.invalidateQueries({ queryKey: ACCOUNT_QUERY_KEY });
      router.replace('/');
    });
    return () => {
      stopToken();
      stopTap();
    };
  }, [authenticated, status, adapters, registerPush, queryClient, router]);

  const value = useMemo(
    () => ({ api, adapters, pushRegistered, registerPush }),
    [api, adapters, pushRegistered, registerPush],
  );
  return <KycContext.Provider value={value}>{children}</KycContext.Provider>;
}

export function useKyc(): KycState {
  const value = useContext(KycContext);
  if (!value) throw new Error('useKyc must be used inside KycProvider');
  return value;
}
