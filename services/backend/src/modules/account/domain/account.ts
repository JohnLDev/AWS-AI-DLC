import type { AccountStatus, Address, PersonalData } from '@kyc/shared';

export type { AccountStatus };

export type StatusOrigin = 'cadastro' | 'webhook' | 'consulta_periodica' | 'mock' | 'nova_tentativa';
/** Próximo passo devolvido pela criação da conta (U2). O `nextStep` de `GET /v1/accounts/me` é outro tipo, em `@kyc/shared`. */
export type AccountCreationNextStep = 'START_KYC' | 'SIGN_IN';

export interface NewAccount {
  id: string;
  personalData: PersonalData;
  address: Address;
  phone: string;
  phoneVerifiedAt: Date;
  status: AccountStatus;
  createdAt: Date;
}

export interface StatusHistoryEntry {
  id: string;
  accountId: string;
  fromStatus: AccountStatus | null;
  toStatus: AccountStatus;
  origin: StatusOrigin;
  eventId: string | null;
  occurredAt: Date;
}

export const INITIAL_STATUS: AccountStatus = 'AGUARDANDO_VALIDACAO';

export class CpfAlreadyRegisteredError extends Error {
  constructor() {
    super('cpf already registered');
    this.name = 'CpfAlreadyRegisteredError';
  }
}
