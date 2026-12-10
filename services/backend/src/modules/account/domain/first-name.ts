/** R-HOM-01: a primeira palavra do nome completo, sem espaços nas pontas. Nome vazio devolve `null`. */
export function firstName(fullName: string | null | undefined): string | null {
  const word = (fullName ?? '').trim().split(/\s+/)[0];
  return word ? word : null;
}
