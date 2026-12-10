/** Classes de falha da Didit (NFR Design, seção 5). Só a primeira conta para o circuit breaker. */

/** Timeout, erro de rede, `5xx` ou `429`. */
export class ProviderUnavailableError extends Error {
  constructor(
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ProviderUnavailableError';
  }
}

/** O circuit breaker está aberto: a chamada nem saiu. Conta para o alarme `KycProviderUnavailable`. */
export class ProviderCircuitOpenError extends ProviderUnavailableError {
  constructor() {
    super('provider circuit breaker is open');
    this.name = 'ProviderCircuitOpenError';
  }
}

/** `401`, `403` ou `402`: chave inválida, revogada ou sem crédito. Pede ação humana e não abre o breaker. */
export class ProviderAuthError extends Error {
  constructor(readonly status: number) {
    super(`provider rejected the credentials (HTTP ${status})`);
    this.name = 'ProviderAuthError';
  }
}

/** Resposta fora do formato esperado. */
export class ProviderUnexpectedResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderUnexpectedResponseError';
  }
}
