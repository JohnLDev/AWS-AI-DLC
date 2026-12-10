import * as SecureStore from 'expo-secure-store';
import { secureTokenStore, STORE_KEYS } from '../src/shared/secure-store';

jest.mock('expo-secure-store', () => {
  const data = new Map<string, string>();
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
    getItemAsync: jest.fn(async (k: string) => data.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void data.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void data.delete(k)),
  };
});

describe('secureTokenStore', () => {
  it('guarda e apaga a sessão e o rascunho no armazenamento seguro, só neste aparelho', async () => {
    expect(await secureTokenStore.getSession()).toBeNull();
    await secureTokenStore.setSession({ accessToken: 'a', refreshToken: 'r' });
    expect(await secureTokenStore.getSession()).toEqual({ accessToken: 'a', refreshToken: 'r' });
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(STORE_KEYS.accessToken, 'a', {
      keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
    });
    await secureTokenStore.clearSession();
    expect(await secureTokenStore.getSession()).toBeNull();
    await secureTokenStore.setDraftToken('d');
    expect(await secureTokenStore.getDraftToken()).toBe('d');
    await secureTokenStore.clearDraft();
    expect(await secureTokenStore.getDraftToken()).toBeNull();
  });
});
