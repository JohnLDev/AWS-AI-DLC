import { normalizeCpf } from './cpf';

/** R-PWD-01 a R-PWD-03 (U2), seguindo a NIST SP 800-63B: tamanho, sem regras de composição. */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export type PasswordRuleViolation = 'TOO_SHORT' | 'TOO_LONG' | 'CONTAINS_CPF' | 'CONTAINS_BIRTH_DATE';

export interface PasswordContext {
  cpf?: string;
  /** AAAA-MM-DD */
  birthDate?: string;
}

/** Tamanho em caracteres Unicode (code points), não em unidades UTF-16. */
export function passwordLength(password: string): number {
  return Array.from(password).length;
}

/** Formas proibidas da data de nascimento: DDMMAAAA, AAAAMMDD e DDMMAA (R-PWD-02). */
export function birthDateForms(isoDate: string): string[] {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return [];
  const [, yyyy, mm, dd] = match as unknown as [string, string, string, string];
  return [`${dd}${mm}${yyyy}`, `${yyyy}${mm}${dd}`, `${dd}${mm}${yyyy.slice(2)}`];
}

export function checkPasswordRules(password: string, context: PasswordContext = {}): PasswordRuleViolation[] {
  const violations: PasswordRuleViolation[] = [];
  const length = passwordLength(password);
  if (length < PASSWORD_MIN_LENGTH) violations.push('TOO_SHORT');
  if (length > PASSWORD_MAX_LENGTH) violations.push('TOO_LONG');
  const digitsOnly = password.replace(/\D/g, '');
  const cpf = context.cpf ? normalizeCpf(context.cpf) : '';
  if (cpf.length === 11 && (password.includes(cpf) || digitsOnly.includes(cpf)))
    violations.push('CONTAINS_CPF');
  if (context.birthDate && birthDateForms(context.birthDate).some((form) => password.includes(form))) {
    violations.push('CONTAINS_BIRTH_DATE');
  }
  return violations;
}
