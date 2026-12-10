import { ApiProblemError } from '../../shared/api/problem';
import { messageForCode } from '../../shared/errors/messages';

/** Mensagens pt-br dos códigos da U2 (frontend-components.md). O `detail` do backend nunca é exibido. */
const MESSAGES: Record<string, string> = {
  DRAFT_NOT_FOUND: 'Seu cadastro expirou. Comece de novo.',
  CPF_ALREADY_REGISTERED: 'Já existe uma conta com esse CPF. Entre com seu CPF e senha.',
  UNDERAGE: 'É preciso ter pelo menos 18 anos para abrir a conta.',
  INVALID_BIRTH_DATE: 'Data de nascimento inválida.',
  WRONG_CODE: 'Código incorreto.',
  TOO_MANY_ATTEMPTS: 'Muitas tentativas erradas. Peça um novo código.',
  CODE_EXPIRED: 'O código expirou. Peça um novo código.',
  NO_ACTIVE_CODE: 'Não há código ativo. Peça um novo código.',
  DOCUMENT_VERSION_NOT_CURRENT: 'O documento foi atualizado. Leia e aceite a nova versão.',
  WEAK_PASSWORD: 'A senha não atende às regras.',
  BREACHED_PASSWORD: 'Essa senha apareceu em vazamentos. Escolha outra.',
  DRAFT_INCOMPLETE: 'Falta completar uma etapa do cadastro.',
  INVALID_CREDENTIALS: 'A senha não confere com a do cadastro. Digite a mesma senha.',
};

/** Mensagens de campo: códigos do `fields` do backend e das validações do app. */
export const FIELD_MESSAGES: Record<string, string> = {
  INVALID_NAME: 'Informe nome e sobrenome.',
  INVALID_CPF: 'CPF inválido.',
  INVALID_DATE: 'Data inválida. Use DD/MM/AAAA.',
  FUTURE_DATE: 'A data não pode ser no futuro.',
  UNDERAGE: 'É preciso ter pelo menos 18 anos.',
  INVALID_EMAIL: 'E-mail inválido.',
  INVALID_INCOME: 'Informe a renda mensal.',
  INVALID_CEP: 'CEP inválido.',
  REQUIRED: 'Campo obrigatório.',
  TOO_LONG: 'Texto longo demais.',
  INVALID_UF: 'Escolha o estado.',
  INVALID_PHONE: 'Informe um celular válido com DDD.',
  INVALID_CODE: 'O código tem 6 dígitos.',
  PASSWORD_MISMATCH: 'As senhas não conferem.',
};

export const PASSWORD_REASON_MESSAGES: Record<string, string> = {
  TOO_SHORT: 'Use pelo menos 8 caracteres.',
  TOO_LONG: 'Use no máximo 128 caracteres.',
  CONTAINS_CPF: 'Não use o seu CPF na senha.',
  CONTAINS_BIRTH_DATE: 'Não use a sua data de nascimento na senha.',
  PROVIDER_POLICY: 'Escolha outra senha.',
};

/** O backend devolve o código genérico do zod (ex.: `CUSTOM`); a mensagem fica genérica por campo. */
const CHECK_FIELD = 'Confira este campo.';

export function fieldMessage(code: string | undefined): string | undefined {
  return code ? (FIELD_MESSAGES[code] ?? CHECK_FIELD) : undefined;
}

export interface ErrorInfo {
  code: string;
  message: string;
  /** Mensagens por campo, em `VALIDATION_FAILED`. */
  fields: Record<string, string>;
  retryAt?: string;
  attemptsLeft?: number;
  reasons: string[];
  missingSteps: string[];
}

export function toErrorInfo(error: unknown): ErrorInfo {
  const code = (error as { code?: unknown })?.code;
  const problem = error instanceof ApiProblemError ? error.problem : undefined;
  const codeText = typeof code === 'string' ? code : 'UNKNOWN';
  const fields: Record<string, string> = {};
  for (const f of problem?.fields ?? []) fields[f.field] = fieldMessage(f.code) ?? CHECK_FIELD;
  let message = MESSAGES[codeText] ?? messageForCode(codeText);
  if (codeText === 'WRONG_CODE' && typeof problem?.attemptsLeft === 'number') {
    message = `Código incorreto. ${problem.attemptsLeft === 1 ? 'Resta 1 tentativa' : `Restam ${problem.attemptsLeft} tentativas`}.`;
  }
  return {
    code: codeText,
    message,
    fields,
    retryAt: problem?.retryAt,
    attemptsLeft: problem?.attemptsLeft,
    reasons: problem?.reasons ?? [],
    missingSteps: problem?.missingSteps ?? [],
  };
}
