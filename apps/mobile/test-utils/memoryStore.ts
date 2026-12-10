import type { SessionTokens, TokenStore } from '../src/shared/secure-store';

export function memoryStore(
  initial: { session?: SessionTokens | null; draft?: string | null } = {},
): TokenStore & {
  session: SessionTokens | null;
  draft: string | null;
} {
  const store = {
    session: initial.session ?? null,
    draft: initial.draft ?? null,
    getSession: async () => store.session,
    setSession: async (tokens: SessionTokens) => {
      store.session = tokens;
    },
    clearSession: async () => {
      store.session = null;
    },
    getDraftToken: async () => store.draft,
    setDraftToken: async (token: string) => {
      store.draft = token;
    },
    clearDraft: async () => {
      store.draft = null;
    },
  };
  return store;
}
