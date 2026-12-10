/** Mensagens em pt-br por `code` (R2.3 e U1-NFR-USA-03). O `detail` do backend nunca é exibido. */
const MESSAGES: Record<string, string> = {
  VALIDATION_FAILED: 'Confira os dados informados.',
  RATE_LIMITED: 'Muitas tentativas. Tente novamente em instantes.',
  PROVIDER_UNAVAILABLE: 'Serviço temporariamente indisponível. Tente novamente mais tarde.',
  NETWORK_ERROR: 'Sem conexão. Verifique sua internet.',
  TIMEOUT: 'A operação demorou demais. Tente novamente.',
  UNAUTHORIZED: 'Sua sessão expirou. Entre novamente.',
};

export const GENERIC_ERROR_MESSAGE = 'Algo deu errado. Tente novamente.';

export function messageForCode(code: string | undefined): string {
  return (code && MESSAGES[code]) || GENERIC_ERROR_MESSAGE;
}
