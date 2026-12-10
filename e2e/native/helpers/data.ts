import { randomInt } from 'node:crypto';

/** Um CPF válido e novo por teste: contas são só de inserção, então cada cenário usa o seu. */
export function newCpf(): string {
  const base = Array.from({ length: 9 }, () => randomInt(0, 10));
  if (base.every((d) => d === base[0])) base[0] = (base[0]! + 1) % 10;
  const digit = (digits: number[]) => {
    const sum = digits.reduce((acc, d, i) => acc + d * (digits.length + 1 - i), 0);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  const first = digit(base);
  const second = digit([...base, first]);
  return [...base, first, second].join('');
}

/**
 * CPF válido cujo último dígito é `lastDigit`. Com `ADAPTER_KYC=mock`, o último dígito decide o resultado:
 * 0 a 4 aprova, 5 a 7 nega, 8 aprova depois da análise e 9 nega depois da análise (R-MCK-01).
 */
export function newCpfEndingWith(lastDigit: number): string {
  for (;;) {
    const cpf = newCpf();
    if (cpf.endsWith(String(lastDigit))) return cpf;
  }
}
export const PASSWORD = 'cavalo azul bateria grampo';

export const PERSON = {
  fullName: 'Ana Souza',
  birthDate: '15031990',
  email: 'ana@example.com',
  income: '500000',
};

export const ADDRESS = {
  cep: '01310100',
  street: 'Av. Paulista',
  number: '1000',
  district: 'Bela Vista',
  city: 'São Paulo',
  uf: 'SP',
};

/**
 * Um celular novo por uso: o backend aceita no máximo 5 códigos por número por hora (R-PHN-05), e esse
 * limite não é configurável. Com um número fixo, os cenários se bloqueariam entre si.
 */
export function newPhone(): string {
  return `119${Array.from({ length: 8 }, () => randomInt(0, 10)).join('')}`;
}
export const SIMULATED_CODE = '000000';

/** API local do teste (scripts/run-e2e.sh). */
export const API_URL = process.env.E2E_API_URL ?? 'http://127.0.0.1:3000';

/** Cria uma conta direto pela API, para o cenário de CPF já cadastrado (CAD-02). */
export async function createAccountViaApi(cpf: string): Promise<void> {
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const response = await fetch(`${API_URL}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { 'x-registration-token': token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${method} ${path} -> ${response.status}`);
    return response.status === 204 ? undefined : response.json();
  };
  const { draftToken } = (await call('POST', '/v1/registration-drafts')) as { draftToken: string };
  await call('PUT', '/v1/registration-drafts/current/personal-data', draftToken, {
    fullName: PERSON.fullName,
    cpf,
    birthDate: '1990-03-15',
    email: PERSON.email,
    monthlyIncomeCents: 500000,
  });
  await call('PUT', '/v1/registration-drafts/current/address', draftToken, ADDRESS);
  await call('POST', '/v1/registration-drafts/current/phone-codes', draftToken, {
    phone: `+55${newPhone()}`,
  });
  await call('POST', '/v1/registration-drafts/current/phone-verifications', draftToken, {
    code: SIMULATED_CODE,
  });
  const docs = (await call('GET', '/v1/consent-documents/current')) as {
    documentType: string;
    version: string;
  }[];
  await call('PUT', '/v1/registration-drafts/current/consents', draftToken, {
    acceptances: docs.map((d) => ({ documentType: d.documentType, documentVersion: d.version })),
  });
  await call('POST', '/v1/accounts', draftToken, { password: PASSWORD });
}

/** Login direto pela API (só para preparar o estado da conta). */
async function apiRequest(method: string, path: string, token?: string, body?: unknown) {
  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${path} -> ${response.status}`);
  return response.status === 204 ? undefined : response.json();
}

/**
 * Leva a conta ao resultado do mock pela API (o último dígito do CPF decide): inicia a sessão, avisa a conclusão do SDK e
 * espera o worker aplicar a decisão. Devolve o status final (`APROVADA` ou `NEGADA`).
 */
export async function finishKycViaApi(cpf: string): Promise<string> {
  const tokens = (await apiRequest('POST', '/v1/auth/sessions', undefined, { cpf, password: PASSWORD })) as {
    accessToken: string;
  };
  await apiRequest('POST', '/v1/kyc/sessions', tokens.accessToken, {});
  await apiRequest('POST', '/v1/kyc/sessions/current/sdk-completions', tokens.accessToken, {});
  const deadline = Date.now() + 90_000;
  for (;;) {
    const account = (await apiRequest('GET', '/v1/accounts/me', tokens.accessToken)) as { status: string };
    if (account.status === 'APROVADA' || account.status === 'NEGADA') return account.status;
    if (Date.now() > deadline) throw new Error(`a conta não chegou a um resultado (${account.status})`);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}
