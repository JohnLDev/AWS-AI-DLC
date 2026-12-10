import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import type { AccountView } from '@kyc/shared';
import { ACCOUNT_QUERY_KEY, useKyc } from './KycProvider';
import { SDK_ERROR_MESSAGE, kycErrorInfo, startErrorMessage } from './messages';
import { routeForNextStep } from './routes';

export interface StartVerification {
  busy: boolean;
  error: string | null;
  cameraDenied: boolean;
  start(): Promise<void>;
}

/**
 * Fluxo da tela de início (frontend-components.md): push, câmera, sessão, SDK e aviso de conclusão.
 * Serve também ao "Validar de novo" da tela de espera. O botão fica bloqueado durante o fluxo (um envio por vez).
 */
export function useStartVerification(
  options: { onDone?: (account: AccountView) => void } = {},
): StartVerification {
  const { api, adapters, registerPush } = useKyc();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cameraDenied, setCameraDenied] = useState(false);
  const running = useRef(false);
  /** O SDK terminou, mas o aviso ao backend falhou: a nova tentativa repete só o aviso. */
  const pendingNotice = useRef<{ sdkResult?: string } | null>(null);

  const finish = useCallback(async () => {
    const account = await queryClient.fetchQuery({
      queryKey: ACCOUNT_QUERY_KEY,
      queryFn: api.getAccount,
      staleTime: 0,
    });
    if (options.onDone) options.onDone(account);
    else router.replace(routeForNextStep(account.nextStep));
  }, [api, queryClient, router, options]);

  const start = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    setCameraDenied(false);
    try {
      if (pendingNotice.current) {
        await api.notifySdkCompleted(pendingNotice.current.sdkResult);
        pendingNotice.current = null;
        await finish();
        return;
      }
      // R-PSH-03: a pessoa nunca é impedida de seguir, concedendo ou não o push.
      await registerPush({ askPermission: true });
      if (!(await adapters.camera.requestPermission())) {
        setCameraDenied(true);
        return;
      }
      let session;
      try {
        session = await api.startSession();
      } catch (caught) {
        const info = kycErrorInfo(caught);
        if (info.code === 'KYC_NOT_ALLOWED') {
          await queryClient.invalidateQueries({ queryKey: ACCOUNT_QUERY_KEY });
          router.replace('/');
          return;
        }
        setError(startErrorMessage(caught));
        return;
      }
      let sdkResult: string | undefined;
      if (session.provider !== 'mock') {
        const outcome = await adapters.sdk.startVerification(session.sessionToken);
        if (outcome.kind === 'CANCELLED') return;
        if (outcome.kind === 'CAMERA_DENIED') {
          setCameraDenied(true);
          return;
        }
        if (outcome.kind === 'ERROR') {
          setError(SDK_ERROR_MESSAGE);
          return;
        }
        sdkResult = outcome.sdkResult;
      }
      pendingNotice.current = { sdkResult };
      await api.notifySdkCompleted(sdkResult);
      pendingNotice.current = null;
      await finish();
    } catch (caught) {
      setError(kycErrorInfo(caught).message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [adapters, api, finish, queryClient, registerPush, router]);

  return { busy, error, cameraDenied, start };
}
