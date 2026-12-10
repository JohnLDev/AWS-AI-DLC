/** R-PER-01 e R-ADR-03 (U2): textos sem espaços nas pontas e com espaços internos reduzidos a um. */
export function normalizeText(input: string): string {
  return input.normalize('NFC').trim().replace(/\s+/g, ' ');
}

/** Letras (com acento), espaços, apóstrofo e hífen; 3 a 120 caracteres; pelo menos 2 palavras. */
const NAME_CHARS = /^[\p{L}' -]+$/u;

export function isValidFullName(input: string): boolean {
  const name = normalizeText(input);
  if (name.length < 3 || name.length > 120) return false;
  if (!NAME_CHARS.test(name)) return false;
  return name.split(' ').filter((part) => /\p{L}/u.test(part)).length >= 2;
}
