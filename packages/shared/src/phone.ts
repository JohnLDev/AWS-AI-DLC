/** R-PHN-01 (U2): só celular brasileiro, DDD válido e 9 dígitos começando com 9, guardado em E.164. */

/** DDDs em uso no Brasil (plano de numeração da Anatel). */
export const VALID_DDDS: ReadonlySet<number> = new Set([
  11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38, 41, 42, 43, 44, 45, 46,
  47, 48, 49, 51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69, 71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85,
  86, 87, 88, 89, 91, 92, 93, 94, 95, 96, 97, 98, 99,
]);

const E164_BR_MOBILE = /^\+55(\d{2})(9\d{8})$/;

/** Aceita máscara, espaços e o prefixo +55 opcional. Devolve `+55DD9XXXXXXXX` ou null. */
export function normalizePhone(input: string): string | null {
  let digits = input.replace(/\D/g, '');
  if (digits.length === 13 && digits.startsWith('55')) digits = digits.slice(2);
  if (digits.length !== 11) return null;
  const candidate = `+55${digits}`;
  const match = E164_BR_MOBILE.exec(candidate);
  if (!match || !VALID_DDDS.has(Number(match[1]))) return null;
  return candidate;
}

export function isValidPhone(input: string): boolean {
  return normalizePhone(input) !== null;
}

/** Formata `+55DD9XXXXXXXX` como `(DD) 9XXXX-XXXX`. */
export function formatPhone(e164: string): string {
  const match = E164_BR_MOBILE.exec(e164);
  if (!match) throw new Error('formatPhone expects a Brazilian mobile number in E.164');
  const [, ddd, number] = match as unknown as [string, string, string];
  return `(${ddd}) ${number.slice(0, 5)}-${number.slice(5)}`;
}
