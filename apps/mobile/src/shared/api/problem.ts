/** Resposta de erro do backend (RFC 9457 com `code` estável, E2 da U1). */
export interface ApiProblem {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  code: string;
  retryAt?: string;
  fields?: { field: string; code: string }[];
  /** Extensões da U2: tentativas restantes, motivos da senha e etapas que faltam. */
  attemptsLeft?: number;
  reasons?: string[];
  missingSteps?: string[];
}

export class ApiProblemError extends Error {
  constructor(readonly problem: ApiProblem) {
    super(problem.code);
    this.name = 'ApiProblemError';
  }

  get code(): string {
    return this.problem.code;
  }
}

export class NetworkError extends Error {
  readonly code = 'NETWORK_ERROR';
}

export class TimeoutError extends Error {
  readonly code = 'TIMEOUT';
}

export function isApiProblem(value: unknown): value is ApiProblem {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as ApiProblem).code === 'string' &&
    typeof (value as ApiProblem).status === 'number'
  );
}
