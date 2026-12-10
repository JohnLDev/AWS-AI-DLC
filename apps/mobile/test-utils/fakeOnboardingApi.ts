import {
  addressSchema,
  checkPasswordRules,
  consentsSchema,
  evaluateBirthDate,
  personalDataSchema,
  phoneCodeSchema,
  phoneSchema,
  type AccountView,
  type Address,
  type PersonalData,
} from '@kyc/shared';
import type { z } from 'zod';
import type { DraftStep, DraftView } from '../src/features/onboarding/api';

/** Backend simulado da U2 para os testes do app: mesmos contratos e códigos de erro da API `/v1`. */

interface FakeDraft {
  personalData: PersonalData | null;
  address: Address | null;
  phone: string | null;
  phoneVerified: boolean;
  consents: {
    documentType: 'TERMS_OF_USE' | 'PRIVACY_POLICY';
    documentVersion: string;
    acceptedAt: string;
  }[];
  codeAttempts: number;
  codeActive: boolean;
  lastCodeAt: number | null;
  completed: boolean;
}

export const DOCUMENTS = [
  {
    documentType: 'TERMS_OF_USE',
    version: '1.0.0',
    title: 'Termos de uso',
    content: 'Texto dos termos.',
    contentHash: 'a'.repeat(64),
  },
  {
    documentType: 'PRIVACY_POLICY',
    version: '1.0.0',
    title: 'Política de privacidade',
    content: 'Texto da política.',
    contentHash: 'b'.repeat(64),
  },
] as const;

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const problem = (status: number, code: string, extras: Record<string, unknown> = {}) =>
  json(status, {
    type: 'about:blank',
    title: code,
    status,
    detail: 'detail',
    instance: 'urn:request:1',
    code,
    ...extras,
  });

function validationProblem(error: z.ZodError) {
  return problem(400, 'VALIDATION_FAILED', {
    fields: error.issues.map((issue) => ({ field: issue.path.join('.'), code: issue.code.toUpperCase() })),
  });
}

export function emptyDraft(): FakeDraft {
  return {
    personalData: null,
    address: null,
    phone: null,
    phoneVerified: false,
    consents: [],
    codeAttempts: 0,
    codeActive: false,
    lastCodeAt: null,
    completed: false,
  };
}

function missing(d: FakeDraft): DraftStep[] {
  const steps: DraftStep[] = [];
  if (!d.personalData) steps.push('PERSONAL_DATA');
  if (!d.address) steps.push('ADDRESS');
  if (!d.phone) steps.push('PHONE');
  if (!d.phoneVerified) steps.push('PHONE_CODE');
  if (
    DOCUMENTS.some(
      (doc) =>
        !d.consents.some((c) => c.documentType === doc.documentType && c.documentVersion === doc.version),
    )
  ) {
    steps.push('CONSENTS');
  }
  return steps;
}

function view(d: FakeDraft): DraftView {
  const steps = missing(d);
  return {
    step: steps.filter((s) => s !== 'CONSENTS')[0] ?? 'PASSWORD',
    missingSteps: steps,
    personalData: d.personalData,
    address: d.address,
    phone: d.phone,
    phoneVerified: d.phoneVerified,
    consents: d.consents,
    expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  };
}

export function fakeOnboardingApi() {
  const drafts = new Map<string, FakeDraft>();
  const registeredCpfs = new Set<string>();
  const breached = new Set<string>();
  const calls: { method: string; path: string; body: unknown }[] = [];
  /** Estado do KYC (U3): a conta que `GET /v1/accounts/me` devolve e o que o backend simulado registrou. */
  /** Estado do acesso (U4): as credenciais válidas por CPF e o que o backend simulado registrou. */
  const auth = {
    credentials: new Map<string, string>(),
    firstName: 'Ana' as string | null,
    logins: [] as { cpf: string; password: string }[],
    logouts: [] as string[],
    pushTokenRemovals: 0,
  };
  const kyc = {
    account: {
      accountId: 'acc-1',
      status: 'AGUARDANDO_VALIDACAO',
      nextStep: 'START_KYC',
      retriesLeft: 3,
      resultDelayed: false,
    } as AccountView,
    provider: 'didit' as 'didit' | 'mock',
    sessionsStarted: 0,
    sdkCompletions: [] as (string | undefined)[],
    pushTokens: [] as { token: string; platform: string }[],
  };
  const overrides: { method: string; path: string; response: () => Response }[] = [];
  let seq = 0;

  async function handle(url: string, init: RequestInit = {}): Promise<Response> {
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });
    const override = overrides.findIndex((o) => o.method === method && o.path === path);
    if (override >= 0) return overrides.splice(override, 1)[0]!.response();

    const headers = (init.headers ?? {}) as Record<string, string>;
    const token = headers['x-registration-token'];
    const draft = token ? drafts.get(token) : undefined;

    if (method === 'POST' && path === '/v1/registration-drafts') {
      seq += 1;
      const draftToken = `draft-token-${seq}`;
      drafts.set(draftToken, emptyDraft());
      return json(201, { draftToken, expiresAt: new Date().toISOString(), step: 'PERSONAL_DATA' });
    }
    if (method === 'GET' && path === '/v1/consent-documents/current') return json(200, DOCUMENTS);

    if (path === '/v1/auth/sessions' && method === 'POST') {
      const { cpf, password } = body as { cpf: string; password: string };
      auth.logins.push({ cpf, password });
      if (auth.credentials.get(cpf) !== password) return problem(401, 'INVALID_CREDENTIALS');
      return json(200, { accessToken: 'access-login', refreshToken: 'refresh-login', accessExpiresIn: 900 });
    }
    if (path === '/v1/auth/sessions/refresh') return problem(401, 'INVALID_REFRESH_TOKEN');
    if (path === '/v1/auth/sessions/current' && method === 'DELETE') {
      if (!headers.authorization) return problem(401, 'UNAUTHORIZED');
      auth.logouts.push((body as { refreshToken: string }).refreshToken);
      return json(204);
    }
    if (
      path === '/v1/accounts/me' ||
      path === '/v1/home' ||
      path.startsWith('/v1/kyc/') ||
      path.startsWith('/v1/push-tokens/')
    ) {
      if (!headers.authorization) return problem(401, 'UNAUTHORIZED');
      switch (`${method} ${path}`) {
        case 'GET /v1/accounts/me':
          return json(200, kyc.account);
        case 'POST /v1/kyc/sessions':
          if (kyc.account.status !== 'AGUARDANDO_VALIDACAO') return problem(409, 'KYC_NOT_ALLOWED');
          kyc.sessionsStarted += 1;
          return json(201, { sessionToken: `sdk-token-${kyc.sessionsStarted}`, provider: kyc.provider });
        case 'POST /v1/kyc/sessions/current/sdk-completions':
          kyc.sdkCompletions.push((body as { sdkResult?: string } | undefined)?.sdkResult);
          kyc.account = { ...kyc.account, nextStep: 'WAIT_RESULT', resultDelayed: false };
          return json(204);
        case 'GET /v1/home':
          if (kyc.account.nextStep !== 'HOME') return problem(403, 'ACCOUNT_NOT_APPROVED');
          return json(200, { firstName: auth.firstName });
        case 'DELETE /v1/push-tokens/current':
          auth.pushTokenRemovals += 1;
          return json(204);
        case 'PUT /v1/push-tokens/current':
          kyc.pushTokens.push(body as { token: string; platform: string });
          return json(204);
        default:
          return problem(404, 'NOT_FOUND');
      }
    }
    if (method === 'POST' && path === '/v1/accounts/me/kyc-retries') {
      if (!headers.authorization) return problem(401, 'UNAUTHORIZED');
      if (kyc.account.nextStep !== 'DECLINED_CAN_RETRY') {
        return problem(422, 'RETRY_TOO_EARLY', { retryAt: kyc.account.retryAvailableAt });
      }
      kyc.account = {
        ...kyc.account,
        status: 'AGUARDANDO_VALIDACAO',
        nextStep: 'START_KYC',
        retriesLeft: kyc.account.retriesLeft - 1,
      };
      return json(200, kyc.account);
    }
    const needsDraft =
      path.startsWith('/v1/registration-drafts/current') ||
      path === '/v1/password-checks' ||
      path === '/v1/accounts';
    if (needsDraft && (!draft || (draft.completed && path !== '/v1/accounts')))
      return problem(404, 'DRAFT_NOT_FOUND');
    const d = draft!;

    switch (`${method} ${path}`) {
      case 'GET /v1/registration-drafts/current':
        return json(200, view(d));
      case 'DELETE /v1/registration-drafts/current':
        drafts.delete(token!);
        return json(204);
      case 'PUT /v1/registration-drafts/current/personal-data': {
        const parsed = personalDataSchema.safeParse(body);
        if (!parsed.success) return validationProblem(parsed.error);
        const birth = evaluateBirthDate(parsed.data.birthDate, new Date());
        if (!birth.ok) return problem(422, 'INVALID_BIRTH_DATE');
        if (!birth.isAdult) return problem(422, 'UNDERAGE');
        if (registeredCpfs.has(parsed.data.cpf)) return problem(409, 'CPF_ALREADY_REGISTERED');
        d.personalData = parsed.data;
        return json(200, view(d));
      }
      case 'PUT /v1/registration-drafts/current/address': {
        const parsed = addressSchema.safeParse(body);
        if (!parsed.success) return validationProblem(parsed.error);
        d.address = parsed.data;
        return json(200, view(d));
      }
      case 'POST /v1/registration-drafts/current/phone-codes': {
        const parsed = phoneSchema.safeParse(body);
        if (!parsed.success) return validationProblem(parsed.error);
        const now = Date.now();
        if (d.lastCodeAt && now - d.lastCodeAt < 60_000) {
          return problem(429, 'RATE_LIMITED', { retryAt: new Date(d.lastCodeAt + 60_000).toISOString() });
        }
        if (d.phone !== parsed.data.phone) d.phoneVerified = false;
        d.phone = parsed.data.phone;
        d.codeActive = true;
        d.codeAttempts = 0;
        d.lastCodeAt = now;
        return json(202, {
          expiresAt: new Date(now + 600_000).toISOString(),
          resendAvailableAt: new Date(now + 60_000).toISOString(),
        });
      }
      case 'POST /v1/registration-drafts/current/phone-verifications': {
        const parsed = phoneCodeSchema.safeParse(body);
        if (!parsed.success) return validationProblem(parsed.error);
        if (!d.codeActive) return problem(422, 'NO_ACTIVE_CODE');
        if (parsed.data.code === '000000') {
          d.codeActive = false;
          d.phoneVerified = true;
          return json(200, view(d));
        }
        d.codeAttempts += 1;
        if (d.codeAttempts >= 5) {
          d.codeActive = false;
          return problem(422, 'TOO_MANY_ATTEMPTS');
        }
        return problem(422, 'WRONG_CODE', { attemptsLeft: 5 - d.codeAttempts });
      }
      case 'PUT /v1/registration-drafts/current/consents': {
        const parsed = consentsSchema.safeParse(body);
        if (!parsed.success) return validationProblem(parsed.error);
        for (const a of parsed.data.acceptances) {
          const doc = DOCUMENTS.find((x) => x.documentType === a.documentType);
          if (!doc || doc.version !== a.documentVersion) return problem(422, 'DOCUMENT_VERSION_NOT_CURRENT');
          d.consents = [
            ...d.consents.filter((c) => c.documentType !== a.documentType),
            { ...a, acceptedAt: new Date().toISOString() },
          ];
        }
        return json(200, view(d));
      }
      case 'POST /v1/password-checks': {
        const password = String((body as { password?: string })?.password ?? '');
        const reasons = checkPasswordRules(password, {
          cpf: d.personalData?.cpf,
          birthDate: d.personalData?.birthDate,
        });
        if (reasons.length) return problem(422, 'WEAK_PASSWORD', { reasons });
        if (breached.has(password)) return problem(422, 'BREACHED_PASSWORD');
        return json(200, { ok: true });
      }
      case 'POST /v1/accounts': {
        const steps = missing(d);
        if (steps.length && !d.completed) return problem(409, 'DRAFT_INCOMPLETE', { missingSteps: steps });
        const cpf = d.personalData?.cpf ?? 'done';
        if (!d.completed && registeredCpfs.has(cpf)) return problem(409, 'CPF_ALREADY_REGISTERED');
        registeredCpfs.add(cpf);
        d.completed = true;
        return json(201, {
          accountId: 'acc-1',
          status: 'AGUARDANDO_VALIDACAO',
          nextStep: 'START_KYC',
          tokens: { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 900 },
        });
      }
      default:
        return problem(404, 'NOT_FOUND');
    }
  }

  return {
    fetch: jest.fn(handle) as unknown as typeof fetch,
    drafts,
    registeredCpfs,
    breached,
    calls,
    kyc,
    auth,
    /** A próxima chamada a `method path` falha como falta de rede. */
    failOnce(method: string, path: string) {
      overrides.push({
        method,
        path,
        response: () => {
          throw new TypeError('Network request failed');
        },
      });
    },
    /** A próxima chamada a `method path` roda `respond` (que pode mudar o estado do servidor) e devolve o que ele devolver. */
    respondOnceWith(method: string, path: string, respond: () => Response) {
      overrides.push({ method, path, response: respond });
    },
    /** Muda a conta que o backend simulado devolve. */
    setAccount(account: Partial<AccountView>) {
      kyc.account = { ...kyc.account, ...account };
    },
    /** A próxima chamada a `method path` recebe esta resposta. */
    respondOnce(
      method: string,
      path: string,
      status: number,
      code: string,
      extras: Record<string, unknown> = {},
    ) {
      overrides.push({ method, path, response: () => problem(status, code, extras) });
    },
    /** Rascunho já preenchido até uma etapa, para os testes de retomada. */
    seedDraft(token: string, data: Partial<FakeDraft>) {
      drafts.set(token, { ...emptyDraft(), ...data });
    },
  };
}

export type FakeOnboardingApi = ReturnType<typeof fakeOnboardingApi>;
