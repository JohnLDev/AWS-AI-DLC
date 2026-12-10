import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useApiClient } from '../../shared/api/ApiProvider';
import { useSession } from '../../shared/session/SessionProvider';
import { onboardingApi, type AccountCreated, type DraftView, type OnboardingApi } from './api';
import { toErrorInfo, type ErrorInfo } from './messages';

export const DRAFT_QUERY_KEY = ['registration-draft'] as const;
export const CONSENT_DOCUMENTS_QUERY_KEY = ['consent-documents'] as const;

export interface PhoneCodeInfo {
  phone: string;
  resendAvailableAt: string;
}

export interface OnboardingState {
  api: OnboardingApi;
  draft: DraftView | null;
  draftLoading: boolean;
  /** Senha só em memória (R-PWD-06): nunca vai para o armazenamento do aparelho. */
  password: string | null;
  setPassword(password: string | null): void;
  phoneCode: PhoneCodeInfo | null;
  setPhoneCode(info: PhoneCodeInfo | null): void;
  /** Cria o rascunho se o aparelho ainda não tem token (CAD-05). */
  ensureDraft(): Promise<void>;
  applyDraft(view: DraftView): Promise<void>;
  /** Rascunho expirado ou inexistente: apaga o token e volta às boas-vindas. */
  expire(): Promise<void>;
  /** "Recomeçar cadastro" (R-DRF-05): apaga o rascunho no backend e no aparelho. */
  restart(): Promise<void>;
  /** Conta criada: guarda os tokens, apaga o rascunho e a senha. */
  finish(result: AccountCreated): Promise<void>;
}

const OnboardingContext = createContext<OnboardingState | null>(null);

/** Estado do fluxo de cadastro (frontend-components.md, U2). */
export function OnboardingProvider({ children }: { children: ReactNode }) {
  const client = useApiClient();
  const api = useMemo(() => onboardingApi(client), [client]);
  const session = useSession();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [password, setPassword] = useState<string | null>(null);
  const [phoneCode, setPhoneCode] = useState<PhoneCodeInfo | null>(null);
  const expiring = useRef(false);

  const draftQuery = useQuery({
    queryKey: DRAFT_QUERY_KEY,
    queryFn: api.getDraft,
    enabled: session.hasDraft,
    retry: false,
  });

  const forget = useCallback(async () => {
    setPassword(null);
    setPhoneCode(null);
    await session.clearDraft();
    queryClient.removeQueries({ queryKey: DRAFT_QUERY_KEY });
  }, [queryClient, session]);

  const expire = useCallback(async () => {
    if (expiring.current) return;
    expiring.current = true;
    try {
      await forget();
      router.replace('/');
    } finally {
      expiring.current = false;
    }
  }, [forget, router]);

  useEffect(() => {
    if (draftQuery.error && toErrorInfo(draftQuery.error).code === 'DRAFT_NOT_FOUND') void expire();
  }, [draftQuery.error, expire]);

  const ensureDraft = useCallback(async () => {
    if (session.hasDraft) return;
    const { draftToken } = await api.startDraft();
    await session.setDraftToken(draftToken);
  }, [api, session]);

  const applyDraft = useCallback(
    async (view: DraftView) => {
      // Uma leitura em andamento não pode sobrescrever o estado mais novo devolvido pela gravação.
      await queryClient.cancelQueries({ queryKey: DRAFT_QUERY_KEY });
      queryClient.setQueryData(DRAFT_QUERY_KEY, view);
    },
    [queryClient],
  );

  const restart = useCallback(async () => {
    try {
      await api.discardDraft();
    } catch (error) {
      if (toErrorInfo(error).code !== 'DRAFT_NOT_FOUND') throw error;
    }
    await forget();
  }, [api, forget]);

  const finish = useCallback(
    async (result: AccountCreated) => {
      if (result.tokens) {
        await session.signIn({
          accessToken: result.tokens.accessToken,
          refreshToken: result.tokens.refreshToken,
        });
      }
      await forget();
    },
    [forget, session],
  );

  const value = useMemo<OnboardingState>(
    () => ({
      api,
      draft: draftQuery.data ?? null,
      draftLoading: session.hasDraft && draftQuery.isPending,
      password,
      setPassword,
      phoneCode,
      setPhoneCode,
      ensureDraft,
      applyDraft,
      expire,
      restart,
      finish,
    }),
    [
      api,
      draftQuery.data,
      draftQuery.isPending,
      session.hasDraft,
      password,
      phoneCode,
      ensureDraft,
      applyDraft,
      expire,
      restart,
      finish,
    ],
  );
  return <OnboardingContext.Provider value={value}>{children}</OnboardingContext.Provider>;
}

export function useOnboarding(): OnboardingState {
  const value = useContext(OnboardingContext);
  if (!value) throw new Error('useOnboarding must be used inside OnboardingProvider');
  return value;
}

/**
 * Envio de formulário: bloqueia envio duplicado, guarda o erro para a tela e trata o rascunho expirado
 * (`DRAFT_NOT_FOUND`) voltando às boas-vindas.
 */
export function useSubmit() {
  const { expire } = useOnboarding();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorInfo | null>(null);
  const running = useRef(false);

  const submit = useCallback(
    async (work: () => Promise<void>): Promise<boolean> => {
      if (running.current) return false;
      running.current = true;
      setBusy(true);
      setError(null);
      try {
        await work();
        return true;
      } catch (caught) {
        const info = toErrorInfo(caught);
        if (info.code === 'DRAFT_NOT_FOUND') await expire();
        else setError(info);
        return false;
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [expire],
  );

  return { busy, error, setError, submit };
}
