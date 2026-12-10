import { computeCheckDigit } from './cpf';

/**
 * Gera um CPF válido a partir de 9 dígitos base (R7.7). Usado em testes e no mock de KYC,
 * que decide o resultado pelo último dígito (FR-09).
 */
export function cpfFromBase(base: readonly number[]): string {
  if (base.length !== 9 || base.some((d) => !Number.isInteger(d) || d < 0 || d > 9)) {
    throw new Error('cpfFromBase expects 9 digits');
  }
  const first = computeCheckDigit(base);
  const second = computeCheckDigit([...base, first]);
  return [...base, first, second].join('');
}

/**
 * Gera um CPF válido terminado em `lastDigit`, procurando a partir de uma base inicial.
 * Determinístico para a mesma semente.
 */
export function generateCpfEndingWith(lastDigit: number, seed = 0): string {
  if (!Number.isInteger(lastDigit) || lastDigit < 0 || lastDigit > 9) {
    throw new Error('lastDigit must be 0-9');
  }
  for (let n = seed; n < seed + 100_000; n += 1) {
    const base = String(100_000_000 + (n % 800_000_000))
      .slice(-9)
      .split('')
      .map(Number);
    if (new Set(base).size === 1) continue;
    const cpf = cpfFromBase(base);
    if (cpf.endsWith(String(lastDigit))) return cpf;
  }
  throw new Error('could not generate CPF');
}
