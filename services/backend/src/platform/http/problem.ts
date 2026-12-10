/** E2 (domain-entities.md, U1): erro de API no formato RFC 9457, com `instance` e `code` estável. */
export interface FieldError {
  field: string;
  code: string;
}

export interface ApiProblemBody {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  code: string;
  retryAt?: string;
  fields?: FieldError[];
  [extension: string]: unknown;
}

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly title: string,
    readonly detail: string,
    readonly extras: { retryAt?: string; fields?: FieldError[]; [extension: string]: unknown } = {},
  ) {
    super(detail);
    this.name = 'ApiError';
  }
}

export const Errors = {
  validation: (fields: FieldError[]) =>
    new ApiError(400, 'VALIDATION_FAILED', 'Invalid request', 'One or more fields are invalid.', { fields }),
  invalidJson: () =>
    new ApiError(400, 'INVALID_JSON', 'Invalid request', 'The request body is not valid JSON.'),
  payloadTooLarge: () =>
    new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Payload too large', 'The request body is too large.'),
  unauthorized: () => new ApiError(401, 'UNAUTHORIZED', 'Unauthorized', 'Authentication is required.'),
  notFound: () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The resource was not found.'),
  rateLimited: (retryAt: string) =>
    new ApiError(429, 'RATE_LIMITED', 'Too many requests', 'Too many requests. Try again later.', {
      retryAt,
    }),
  forbidden: () => new ApiError(403, 'FORBIDDEN', 'Forbidden', 'You cannot access this resource.'),
  providerUnavailable: (retryAt?: string) =>
    new ApiError(
      503,
      'PROVIDER_UNAVAILABLE',
      'Service unavailable',
      'A required service is unavailable. Try again later.',
      retryAt ? { retryAt } : {},
    ),
  internal: () =>
    new ApiError(500, 'INTERNAL_ERROR', 'Internal error', 'Something went wrong. Try again later.'),
};

/** Erro de negócio com `code` estável (R2.3). `extensions` acrescenta campos ao problem+json, sem dados pessoais. */
export function businessError(
  status: number,
  code: string,
  detail: string,
  extensions: Record<string, unknown> = {},
): ApiError {
  const titles: Record<number, string> = {
    401: 'Unauthorized',
    403: 'Forbidden',
    404: 'Not found',
    409: 'Conflict',
    410: 'Gone',
    422: 'Unprocessable',
    429: 'Too many requests',
    503: 'Service unavailable',
  };
  return new ApiError(status, code, titles[status] ?? 'Error', detail, extensions);
}

export function toProblem(error: ApiError, correlationId: string): ApiProblemBody {
  return {
    type: 'about:blank',
    title: error.title,
    status: error.status,
    detail: error.detail,
    instance: `urn:request:${correlationId}`,
    code: error.code,
    ...Object.fromEntries(Object.entries(error.extras).filter(([, value]) => value !== undefined)),
  };
}
