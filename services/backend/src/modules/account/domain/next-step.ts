import type { AccountStatus, NextStep } from '@kyc/shared';
import { retryAvailableAt, type RetryWait } from './retry-deadline';

export interface ActiveSessionView {
  status: 'ABERTA' | 'SDK_CONCLUIDO' | 'EM_ANALISE';
  pollStoppedAt: Date | null;
}

export interface NextStepInput {
  status: AccountStatus;
  retryCount: number;
  maxRetries: number;
  now: Date;
  /** Transição mais recente para `NEGADA` no histórico. Obrigatória quando a conta está `NEGADA`. */
  declinedAt: Date | null;
  retryWait: RetryWait;
  activeSession: ActiveSessionView | null;
}

export interface NextStepResult {
  nextStep: NextStep;
  retryAvailableAt?: Date;
  resultDelayed: boolean;
}

export class AccountInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccountInvariantError';
  }
}

/** R-ACC-02 e R-ACC-03. Função total sobre os estados válidos. */
export function deriveNextStep(input: NextStepInput): NextStepResult {
  switch (input.status) {
    case 'EM_ANALISE':
      return { nextStep: 'IN_REVIEW', resultDelayed: false };
    case 'APROVADA':
      return { nextStep: 'HOME', resultDelayed: false };
    case 'NEGADA': {
      if (input.retryCount >= input.maxRetries) return { nextStep: 'DECLINED_FINAL', resultDelayed: false };
      if (!input.declinedAt)
        throw new AccountInvariantError('NEGADA account without a decline in the history');
      const availableAt = retryAvailableAt(input.declinedAt, input.retryWait);
      if (input.now.getTime() >= availableAt.getTime()) {
        return { nextStep: 'DECLINED_CAN_RETRY', resultDelayed: false };
      }
      return { nextStep: 'DECLINED_RETRY_LATER', retryAvailableAt: availableAt, resultDelayed: false };
    }
    case 'AGUARDANDO_VALIDACAO': {
      const session = input.activeSession;
      const resultDelayed = session?.pollStoppedAt != null;
      return { nextStep: session?.status === 'SDK_CONCLUIDO' ? 'WAIT_RESULT' : 'START_KYC', resultDelayed };
    }
  }
}
