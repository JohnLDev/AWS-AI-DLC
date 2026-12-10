import type { Address, PersonalData } from '@kyc/shared';

export type AccountStatus = 'AGUARDANDO_VALIDACAO' | 'EM_ANALISE' | 'APROVADA' | 'NEGADA';
export type StatusOrigin = 'cadastro' | 'webhook' | 'consulta_periodica' | 'mock' | 'nova_tentativa';
export type NextStep = 'START_KYC' | 'SIGN_IN';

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
