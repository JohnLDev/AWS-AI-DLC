import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SessionTokens, TokenStore } from '../secure-store';

export type SessionStatus = 'loading' | 'anonymous' | 'authenticated';

/** Motivo da saída da sessão sem ação da pessoa: a renovação falhou (R-APP-05). */
export type ExpiredReason = 'expired' | null;
export interface SessionState {
  status: SessionStatus;
  hasDraft: boolean;
  expiredReason: ExpiredReason;
  signIn(tokens: SessionTokens): Promise<void>;
  signOut(): Promise<void>;
  /** A renovação falhou: apaga a sessão e marca o motivo, para o login mostrar "Sua sessão expirou". */
  expireSession(): Promise<void>;
  /** O login já mostrou o aviso de sessão vencida: apaga o motivo, para ele não voltar. */
  clearExpiredReason(): void;
  /** Refresh token da sessão atual, para o logout revogá-lo no servidor. */
  getRefreshToken(): Promise<string | null>;
  setDraftToken(token: string): Promise<void>;
  clearDraft(): Promise<void>;
}

const SessionContext = createContext<SessionState | null>(null);

/** Estado da sessão a partir do armazenamento seguro (frontend-components.md, U1). */
export function SessionProvider({ store, children }: { store: TokenStore; children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [hasDraft, setHasDraft] = useState(false);
  const [expiredReason, setExpiredReason] = useState<ExpiredReason>(null);

  useEffect(() => {
    let active = true;
    Promise.all([store.getSession(), store.getDraftToken()])
      .then(([session, draft]) => {
        if (!active) return;
        setStatus(session ? 'authenticated' : 'anonymous');
        setHasDraft(Boolean(draft));
      })
      .catch(() => {
        // Falha fechada (SECURITY-15): se o armazenamento seguro não responder, o app segue sem sessão
        // e sem rascunho, em vez de ficar preso no carregamento. A pessoa entra de novo com CPF e senha.
        if (!active) return;
        setStatus('anonymous');
        setHasDraft(false);
      });
    return () => {
      active = false;
    };
  }, [store]);

  const signIn = useCallback(
    async (tokens: SessionTokens) => {
      await store.setSession(tokens);
      setExpiredReason(null);
      setStatus('authenticated');
    },
    [store],
  );
  const signOut = useCallback(async () => {
    await store.clearSession();
    setStatus('anonymous');
  }, [store]);
  const expireSession = useCallback(async () => {
    await store.clearSession();
    setExpiredReason('expired');
    setStatus('anonymous');
  }, [store]);
  const clearExpiredReason = useCallback(() => setExpiredReason(null), []);
  const getRefreshToken = useCallback(async () => (await store.getSession())?.refreshToken ?? null, [store]);
  const setDraftToken = useCallback(
    async (token: string) => {
      await store.setDraftToken(token);
      setHasDraft(true);
    },
    [store],
  );
  const clearDraft = useCallback(async () => {
    await store.clearDraft();
    setHasDraft(false);
  }, [store]);

  const value = useMemo(
    () => ({
      status,
      hasDraft,
      expiredReason,
      signIn,
      signOut,
      expireSession,
      clearExpiredReason,
      getRefreshToken,
      setDraftToken,
      clearDraft,
    }),
    [
      status,
      hasDraft,
      expiredReason,
      signIn,
      signOut,
      expireSession,
      getRefreshToken,
      setDraftToken,
      clearDraft,
    ],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}

export type InitialRoute = 'loading' | 'welcome' | 'resume-draft' | 'account';

/** Rota inicial (frontend-components.md, U1). */
export function resolveInitialRoute(status: SessionStatus, hasDraft: boolean): InitialRoute {
  if (status === 'loading') return 'loading';
  if (status === 'authenticated') return 'account';
  return hasDraft ? 'resume-draft' : 'welcome';
}
