import { toErrorInfo, type ErrorInfo } from '../onboarding/messages';

/** Mensagens pt-br dos códigos da U4. O `detail` do backend nunca é exibido. Nenhuma cita se o CPF existe. */
const MESSAGES: Record<string, string> = {
  INVALID_CREDENTIALS: 'CPF ou senha inválidos.',
  RATE_LIMITED: 'Muitas tentativas. Tente novamente em instantes.',
  INVALID_REFRESH_TOKEN: 'Sua sessão expirou. Entre novamente.',
};

export const SESSION_EXPIRED_MESSAGE = 'Sua sessão expirou. Entre novamente.';

export function authErrorInfo(error: unknown): ErrorInfo {
  const info = toErrorInfo(error);
  const message = MESSAGES[info.code];
  return message ? { ...info, message } : info;
}

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * Horário em que o login volta (R-APP-03): `HH:MM` no fuso do aparelho, com a data (`DD/MM`) se não for hoje.
 * O texto nunca cita CPF, conta nem quantidade de tentativas.
 */
export function lockedMessage(retryAt: string, now: Date = new Date()): string {
  const at = new Date(retryAt);
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  const sameDay = at.toDateString() === now.toDateString();
  const when = sameDay ? time : `${pad(at.getDate())}/${pad(at.getMonth() + 1)} às ${time}`;
  return `Muitas tentativas. Tente de novo a partir de ${when}.`;
}
