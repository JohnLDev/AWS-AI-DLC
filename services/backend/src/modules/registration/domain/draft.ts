import { createHash, randomBytes } from 'node:crypto';
import type { Address, DocumentType, PersonalData } from '@kyc/shared';

/** E1 (domain-entities.md, U2). */
export type DraftStep = 'PERSONAL_DATA' | 'ADDRESS' | 'PHONE' | 'PHONE_CODE' | 'PASSWORD' | 'CONSENTS';

export interface DraftConsent {
  documentType: DocumentType;
  documentVersion: string;
  /** Horário do servidor no momento do aceite (R-CON-03), ISO 8601 com milissegundos. */
  acceptedAt: string;
}

export interface Draft {
  id: string;
  tokenHash: string;
  personalData: PersonalData | null;
  address: Address | null;
  phone: string | null;
  phoneVerifiedAt: Date | null;
  consents: DraftConsent[];
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
  completedAt: Date | null;
  accountId: string | null;
}

export type CurrentVersions = Readonly<Record<DocumentType, string>>;

/** R-DRF-01: 32 bytes aleatórios; o backend guarda só o SHA-256. */
export function generateDraftToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashDraftToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function newDraft(id: string, tokenHash: string, now: Date, ttlHours: number): Draft {
  return {
    id,
    tokenHash,
    personalData: null,
    address: null,
    phone: null,
    phoneVerifiedAt: null,
    consents: [],
    createdAt: now,
    updatedAt: now,
    expiresAt: expiryFrom(now, ttlHours),
    completedAt: null,
    accountId: null,
  };
}

/** R-DRF-03: validade contada da última alteração. */
export function expiryFrom(now: Date, ttlHours: number): Date {
  return new Date(now.getTime() + ttlHours * 60 * 60 * 1000);
}

export function touch(draft: Draft, now: Date, ttlHours: number): Draft {
  return { ...draft, updatedAt: now, expiresAt: expiryFrom(now, ttlHours) };
}

/** Aceites que continuam válidos: só os da versão vigente (R-CON-04). */
export function validConsents(draft: Draft, current: CurrentVersions): DraftConsent[] {
  return draft.consents.filter((consent) => current[consent.documentType] === consent.documentVersion);
}

export function consentsComplete(draft: Draft, current: CurrentVersions): boolean {
  const valid = new Set(validConsents(draft, current).map((consent) => consent.documentType));
  return (Object.keys(current) as DocumentType[]).every((type) => valid.has(type));
}

/** Etapas que faltam para criar a conta (R-ACC-01). A senha não é guardada e por isso não aparece aqui. */
export function missingSteps(draft: Draft, current: CurrentVersions): DraftStep[] {
  const missing: DraftStep[] = [];
  if (!draft.personalData) missing.push('PERSONAL_DATA');
  if (!draft.address) missing.push('ADDRESS');
  if (!draft.phone) missing.push('PHONE');
  if (!draft.phoneVerifiedAt) missing.push('PHONE_CODE');
  if (!consentsComplete(draft, current)) missing.push('CONSENTS');
  return missing;
}

/** R-DRF-06: a etapa atual é a primeira incompleta. Depois do celular confirmado, vem a senha. */
export function currentStep(draft: Draft, current: CurrentVersions): DraftStep {
  const missing = missingSteps(draft, current).filter((step) => step !== 'CONSENTS');
  return missing[0] ?? 'PASSWORD';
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

export function toDraftView(draft: Draft, current: CurrentVersions): DraftView {
  return {
    step: currentStep(draft, current),
    missingSteps: missingSteps(draft, current),
    personalData: draft.personalData,
    address: draft.address,
    phone: draft.phone,
    phoneVerified: draft.phoneVerifiedAt !== null,
    consents: validConsents(draft, current),
    expiresAt: draft.expiresAt.toISOString(),
  };
}
