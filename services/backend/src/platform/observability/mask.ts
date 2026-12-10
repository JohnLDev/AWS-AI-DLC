/**
 * Máscara para identificadores que ajudam a diagnosticar, mas não podem aparecer inteiros no log
 * (`provider_session_id` da Didit, token de push do Expo): só os últimos caracteres ficam visíveis.
 */
export function maskTail(value: string | null | undefined, visible = 4): string {
  if (!value) return '***';
  if (value.length <= visible * 2) return '***';
  return `***${value.slice(-visible)}`;
}
