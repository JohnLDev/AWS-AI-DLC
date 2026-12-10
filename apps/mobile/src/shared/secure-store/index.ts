import * as SecureStore from 'expo-secure-store';

/**
 * Armazenamento seguro (M6): Keychain no iOS e Keystore no Android (OWASP MASVS).
 * Os tokens nunca vão para armazenamento comum.
 */
export const STORE_KEYS = {
  accessToken: 'session.accessToken',
  refreshToken: 'session.refreshToken',
  draftToken: 'registration.draftToken',
} as const;

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
}

export interface TokenStore {
  getSession(): Promise<SessionTokens | null>;
  setSession(tokens: SessionTokens): Promise<void>;
  clearSession(): Promise<void>;
  getDraftToken(): Promise<string | null>;
  setDraftToken(token: string): Promise<void>;
  clearDraft(): Promise<void>;
}

const options: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export const secureTokenStore: TokenStore = {
  async getSession() {
    const [accessToken, refreshToken] = await Promise.all([
      SecureStore.getItemAsync(STORE_KEYS.accessToken, options),
      SecureStore.getItemAsync(STORE_KEYS.refreshToken, options),
    ]);
    return accessToken && refreshToken ? { accessToken, refreshToken } : null;
  },
  async setSession(tokens) {
    await SecureStore.setItemAsync(STORE_KEYS.accessToken, tokens.accessToken, options);
    await SecureStore.setItemAsync(STORE_KEYS.refreshToken, tokens.refreshToken, options);
  },
  async clearSession() {
    await Promise.all([
      SecureStore.deleteItemAsync(STORE_KEYS.accessToken, options),
      SecureStore.deleteItemAsync(STORE_KEYS.refreshToken, options),
    ]);
  },
  getDraftToken: () => SecureStore.getItemAsync(STORE_KEYS.draftToken, options),
  setDraftToken: (token) => SecureStore.setItemAsync(STORE_KEYS.draftToken, token, options),
  clearDraft: () => SecureStore.deleteItemAsync(STORE_KEYS.draftToken, options),
};
