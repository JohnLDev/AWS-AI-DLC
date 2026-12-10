/**
 * R5.4: os eventos do outbox nunca são apagados, então o payload não pode ter dados pessoais.
 * A checagem é por nome de campo, em qualquer nível do objeto.
 */
export const FORBIDDEN_PAYLOAD_KEYS = new Set([
  'cpf',
  'email',
  'fullname',
  'name',
  'phone',
  'birthdate',
  'monthlyincome',
  'address',
  'street',
  'cep',
  'password',
  'token',
  'accesstoken',
  'refreshtoken',
  'sessiontoken',
  'pushtoken',
  'verificationcode',
]);

export class PersonalDataInPayloadError extends Error {
  constructor(readonly key: string) {
    super(`outbox payload must not contain personal data (field "${key}")`);
    this.name = 'PersonalDataInPayloadError';
  }
}

export function findForbiddenKey(value: unknown, depth = 0): string | null {
  if (depth > 10 || value === null || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findForbiddenKey(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_PAYLOAD_KEYS.has(key.toLowerCase().replace(/[_-]/g, ''))) return key;
    const found = findForbiddenKey(child, depth + 1);
    if (found) return found;
  }
  return null;
}

export function assertNoPersonalData(payload: Record<string, unknown>): void {
  const key = findForbiddenKey(payload);
  if (key) throw new PersonalDataInPayloadError(key);
}
