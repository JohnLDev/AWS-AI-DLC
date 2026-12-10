/** Falhas do Expo Push (NFR Design, seção 5). Só a indisponibilidade conta para o circuit breaker. */

/** Timeout, erro de rede, `5xx` ou `429`. */
export class PushUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PushUnavailableError';
  }
}

/** O breaker está aberto: o envio nem saiu. O outbox repete depois. */
export class PushCircuitOpenError extends PushUnavailableError {
  constructor() {
    super('push circuit breaker is open');
    this.name = 'PushCircuitOpenError';
  }
}

/** O Expo recusou o envio por motivo que não é indisponibilidade (`4xx`, credencial, mensagem grande). */
export class PushDeliveryError extends Error {
  constructor(
    message: string,
    readonly reason?: string,
  ) {
    super(message);
    this.name = 'PushDeliveryError';
  }
}
