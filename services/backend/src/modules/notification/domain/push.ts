import type { AccountStatus } from '@kyc/shared';

export type PushPlatform = 'ios' | 'android';

/** Token do Expo Push (R-PSH-01): `ExponentPushToken[...]` ou `ExpoPushToken[...]`, com 10 a 80 caracteres no interior. */
const EXPO_TOKEN = /^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]{10,80}\]$/;

export function isExpoPushToken(value: string): boolean {
  return EXPO_TOKEN.test(value);
}

export function isPushPlatform(value: unknown): value is PushPlatform {
  return value === 'ios' || value === 'android';
}

/** Texto fixo, sem nome, CPF nem o resultado (R-PSH-06, NFR-SEC-14). */
export const PUSH_MESSAGE = {
  title: 'Seu cadastro',
  body: 'Há uma atualização no seu cadastro',
  data: { type: 'ACCOUNT_STATUS' as const },
} as const;

/** R-PSH-05: só quando a conta sai de `EM_ANALISE` para `APROVADA` ou `NEGADA`. */
export function shouldNotify(from: AccountStatus | null, to: AccountStatus): boolean {
  return from === 'EM_ANALISE' && (to === 'APROVADA' || to === 'NEGADA');
}
