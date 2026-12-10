/**
 * JSON canônico do webhook da Didit (`X-Signature-V2`): chaves em ordem crescente em todos os níveis, sem espaços,
 * Unicode preservado. A ordem é a de `Object.keys().sort()`, a mesma da amostra da documentação da Didit.
 * Arrays mantêm a ordem. Strings e números saem como o `JSON.stringify` do Node os escreve.
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const members = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${members.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
