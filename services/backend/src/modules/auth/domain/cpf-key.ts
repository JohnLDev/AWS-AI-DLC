import { createHmac, createHash } from 'node:crypto';

/**
 * Chave do bloqueio: HMAC-SHA256 do CPF com o pepper e o prefixo `login-lockout:` (R-LCK-01). O CPF nunca é gravado
 * na tabela. Vale para CPF com e sem conta.
 */
export function cpfKeyOf(pepper: string, cpf: string): string {
  return createHmac('sha256', pepper).update(`login-lockout:${cpf}`).digest('hex');
}

/** Prefixo de 8 caracteres da chave, para ligar tentativas do mesmo CPF no log sem identificá-lo (Q3 A). */
export const cpfKeySubject = (cpfKey: string): string => cpfKey.slice(0, 8);

/** SHA-256 do refresh token, em hexadecimal. O token em si nunca é gravado nem logado (U4-NFR-SEG-07). */
export function tokenHash(refreshToken: string): string {
  return createHash('sha256').update(refreshToken, 'utf8').digest('hex');
}
