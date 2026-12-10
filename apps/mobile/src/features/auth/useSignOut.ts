import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useApiClient } from '../../shared/api/ApiProvider';
import { useSession } from '../../shared/session/SessionProvider';
import { authApi } from './api';

/** R-OUT-02: cada chamada tem 5 s e a falha é ignorada, para a pessoa sempre conseguir sair. */
export const SIGN_OUT_CALL_TIMEOUT_MS = 5_000;

async function bestEffort(call: () => Promise<unknown>, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      call(),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      }),
    ]);
  } catch {
    // Sem rede ou servidor lento: o refresh token expira sozinho em até 7 dias.
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Saída (AUT-03): tira o push da conta, revoga o refresh token, apaga a sessão e o cache do aparelho e leva ao login.
 * Nenhum passo bloqueia a saída.
 */
export function useSignOut(options: { timeoutMs?: number } = {}) {
  const client = useApiClient();
  const session = useSession();
  const queryClient = useQueryClient();
  const router = useRouter();
  const api = useRef(authApi(client)).current;
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const timeoutMs = options.timeoutMs ?? SIGN_OUT_CALL_TIMEOUT_MS;

  const signOut = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      const refreshToken = await session.getRefreshToken();
      await bestEffort(() => api.removePushToken(), timeoutMs);
      if (refreshToken) await bestEffort(() => api.logout(refreshToken), timeoutMs);
      await session.signOut();
      queryClient.clear();
      router.replace('/sign-in');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [api, queryClient, router, session, timeoutMs]);

  return { signOut, busy };
}
