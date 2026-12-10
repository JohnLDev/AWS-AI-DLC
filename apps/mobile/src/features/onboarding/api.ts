import type { Address, DocumentType, PersonalData } from '@kyc/shared';
import type { ApiClient } from '../../shared/api/client';
import type { SessionTokens } from '../../shared/secure-store';

/** Contratos da API `/v1` da U2 (business-logic-model.md). */
export type DraftStep = 'PERSONAL_DATA' | 'ADDRESS' | 'PHONE' | 'PHONE_CODE' | 'PASSWORD' | 'CONSENTS';

export interface DraftConsent {
  documentType: DocumentType;
  documentVersion: string;
  acceptedAt: string;
}

export interface DraftView {
  step: DraftStep;
  missingSteps: DraftStep[];
  personalData: PersonalData | null;
  address: Address | null;
  phone: string | null;
  phoneVerified: boolean;
  consents: DraftConsent[];
  expiresAt: string;
}

export interface ConsentDocument {
  documentType: DocumentType;
  version: string;
  title: string;
  content: string;
  contentHash: string;
}

export interface PhoneCodeRequested {
  expiresAt: string;
  resendAvailableAt: string;
}

export interface AccountCreated {
  accountId: string;
  status: string;
  nextStep: 'START_KYC' | 'SIGN_IN';
  tokens?: SessionTokens & { expiresIn?: number };
}

const DRAFT = '/v1/registration-drafts';
const CURRENT = `${DRAFT}/current`;

export function onboardingApi(client: ApiClient) {
  const draft = { auth: 'draft' as const };
  return {
    startDraft: () =>
      client.request<{ draftToken: string; expiresAt: string; step: DraftStep }>(DRAFT, { method: 'POST' }),
    getDraft: () => client.request<DraftView>(CURRENT, draft),
    savePersonalData: (data: PersonalData) =>
      client.request<DraftView>(`${CURRENT}/personal-data`, { ...draft, method: 'PUT', body: data }),
    saveAddress: (address: Address) =>
      client.request<DraftView>(`${CURRENT}/address`, { ...draft, method: 'PUT', body: address }),
    requestPhoneCode: (phone: string) =>
      client.request<PhoneCodeRequested>(`${CURRENT}/phone-codes`, {
        ...draft,
        method: 'POST',
        body: { phone },
      }),
    verifyPhoneCode: (code: string) =>
      client.request<DraftView>(`${CURRENT}/phone-verifications`, {
        ...draft,
        method: 'POST',
        body: { code },
      }),
    getConsentDocuments: () => client.request<ConsentDocument[]>('/v1/consent-documents/current'),
    saveConsents: (acceptances: { documentType: DocumentType; documentVersion: string }[]) =>
      client.request<DraftView>(`${CURRENT}/consents`, { ...draft, method: 'PUT', body: { acceptances } }),
    discardDraft: () => client.request<void>(CURRENT, { ...draft, method: 'DELETE' }),
    checkPassword: (password: string) =>
      client.request<{ ok: true }>('/v1/password-checks', { ...draft, method: 'POST', body: { password } }),
    createAccount: (password: string) =>
      client.request<AccountCreated>('/v1/accounts', { ...draft, method: 'POST', body: { password } }),
  };
}

export type OnboardingApi = ReturnType<typeof onboardingApi>;
