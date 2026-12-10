import { toErrorInfo, type ErrorInfo } from '../onboarding/messages';

/** Mensagens pt-br dos códigos da U3. O `detail` do backend nunca é exibido. */
const MESSAGES: Record<string, string> = {
  KYC_NOT_ALLOWED: 'A validação de identidade não está disponível para esta conta agora.',
  NO_ACTIVE_SESSION: 'Não há uma validação em andamento. Inicie de novo.',
  NOT_DECLINED: 'Não é possível tentar de novo agora.',
  RETRY_TOO_EARLY: 'Ainda não é possível tentar de novo.',
  RETRY_LIMIT_REACHED: 'O limite de novas tentativas foi atingido.',
  FORBIDDEN: 'Não foi possível concluir. Entre novamente.',
};

export const SDK_ERROR_MESSAGE = 'Não foi possível abrir a validação. Tente de novo.';
export const CAMERA_DENIED_MESSAGE = 'A câmera é usada para fotografar o documento e fazer a selfie.';

/** Mensagem da tela de início: o `503` aqui é a Didit fora do ar (frontend-components.md). */
export function startErrorMessage(error: unknown): string {
  const info = kycErrorInfo(error);
  return info.code === 'PROVIDER_UNAVAILABLE'
    ? 'Não foi possível iniciar agora. Tente novamente mais tarde.'
    : info.message;
}

export function kycErrorInfo(error: unknown): ErrorInfo {
  const info = toErrorInfo(error);
  const message = MESSAGES[info.code];
  return message ? { ...info, message } : info;
}

/** Data em pt-BR (`DD/MM/AAAA`) no fuso do aparelho. */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}
