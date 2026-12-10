/** Identificadores sintéticos dos eventos que não vêm da Didit (domain-entities.md, E6). */
export const pollEventId = (providerSessionId: string, providerStatus: string): string =>
  `poll:${providerSessionId}:${providerStatus}`;

/** `suffix` é a decisão aplicada ou `FINAL`, na rotina que resolve a revisão do mock. */
export const mockEventId = (providerSessionId: string, suffix: string): string =>
  `mock:${providerSessionId}:${suffix}`;
