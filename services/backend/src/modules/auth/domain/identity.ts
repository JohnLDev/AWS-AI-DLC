/** Port do provedor de identidade (Cognito ou mock). Assinaturas de business-logic-model.md (U2). */
export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  /** Segundos até expirar o access token (900). */
  accessExpiresIn: number;
}

export interface AccessClaims {
  accountId: string;
  issuedAt: number;
  expiresAt: number;
}

export interface IdentityProvider {
  createUser(username: string, password: string): Promise<void>;
  /** Idempotente: um usuário que já não existe conta como sucesso. */
  deleteUser(username: string): Promise<void>;
  /** null para credenciais inválidas. */
  authenticate(username: string, password: string): Promise<SessionTokens | null>;
  /** Lança InvalidTokenError se o token for inválido. */
  verifyAccessToken(token: string): Promise<AccessClaims>;
}

export class InvalidTokenError extends Error {
  constructor(reason = 'invalid token') {
    super(reason);
    this.name = 'InvalidTokenError';
  }
}

/** O provedor recusou a senha pela política dele. */
export class IdentityPasswordRejectedError extends Error {
  constructor() {
    super('password rejected by identity provider');
    this.name = 'IdentityPasswordRejectedError';
  }
}

export class IdentityUnavailableError extends Error {
  readonly code = 'PROVIDER_UNAVAILABLE';
  constructor(cause?: unknown) {
    super('identity provider unavailable', { cause });
    this.name = 'IdentityUnavailableError';
  }
}

export type BreachCheckResult =
  { result: 'BREACHED' } | { result: 'CLEAR' } | { result: 'SKIPPED'; reason: string };

export interface BreachedPasswordChecker {
  check(password: string): Promise<BreachCheckResult>;
}
