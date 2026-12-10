/**
 * Regras R7 (business-rules.md, U1): CPF aceito com ou sem máscara, guardado com 11 dígitos,
 * rejeitado se todos os dígitos forem iguais ou se os dígitos verificadores não conferirem.
 */

export type CpfError = 'INVALID_FORMAT' | 'ALL_SAME_DIGITS' | 'INVALID_CHECK_DIGIT';

export type CpfResult = { ok: true; cpf: string } | { ok: false; error: CpfError };

const MASK_CHARS = /[.\-\s]/g;

/** Remove pontos, hífen e espaços. Não valida. */
export function normalizeCpf(input: string): string {
  return input.replace(MASK_CHARS, '');
}

/** Calcula um dígito verificador a partir dos dígitos informados (pesos decrescentes até 2). */
export function computeCheckDigit(digits: readonly number[]): number {
  const firstWeight = digits.length + 1;
  const sum = digits.reduce((acc, digit, index) => acc + digit * (firstWeight - index), 0);
  const remainder = (sum * 10) % 11;
  return remainder === 10 ? 0 : remainder;
}

export function validateCpf(input: string): CpfResult {
  const cpf = normalizeCpf(input);
  if (!/^\d{11}$/.test(cpf)) {
    return { ok: false, error: 'INVALID_FORMAT' };
  }
  if (/^(\d)\1{10}$/.test(cpf)) {
    return { ok: false, error: 'ALL_SAME_DIGITS' };
  }
  const digits = cpf.split('').map(Number);
  const first = computeCheckDigit(digits.slice(0, 9));
  const second = computeCheckDigit(digits.slice(0, 10));
  if (digits[9] !== first || digits[10] !== second) {
    return { ok: false, error: 'INVALID_CHECK_DIGIT' };
  }
  return { ok: true, cpf };
}

export function isValidCpf(input: string): boolean {
  return validateCpf(input).ok;
}

/** Formata um CPF canônico (11 dígitos) como 000.000.000-00. */
export function formatCpf(cpf: string): string {
  if (!/^\d{11}$/.test(cpf)) {
    throw new Error('formatCpf expects 11 digits');
  }
  return `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;
}

/** Máscara para log (R7.6): mostra só os 2 últimos dígitos. */
export function maskCpf(input: string): string {
  const cpf = normalizeCpf(input);
  const lastTwo = /^\d{11}$/.test(cpf) ? cpf.slice(9) : '**';
  return `***.***.***-${lastTwo}`;
}
