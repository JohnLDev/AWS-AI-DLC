import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SessionTokens, TokenStore } from '../secure-store';

export type SessionStatus = 'loading' | 'anonymous' | 'authenticated';

export interface SessionState {
  status: SessionStatus;
  hasDraft: boolean;
  signIn(tokens: SessionTokens): Promise<void>;
  signOut(): Promise<void>;
  setDraftToken(token: string): Promise<void>;
  clearDraft(): Promise<void>;
}

const SessionContext = createContext<SessionState | null>(null);

/** Estado da sessão a partir do armazenamento seguro (frontend-components.md, U1). */
export function SessionProvider({ store, children }: { store: TokenStore; children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [hasDraft, setHasDraft] = useState(false);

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
      setStatus('authenticated');
    },
    [store],
  );
  const signOut = useCallback(async () => {
    await store.clearSession();
    setStatus('anonymous');
  }, [store]);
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
    () => ({ status, hasDraft, signIn, signOut, setDraftToken, clearDraft }),
    [status, hasDraft, signIn, signOut, setDraftToken, clearDraft],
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
