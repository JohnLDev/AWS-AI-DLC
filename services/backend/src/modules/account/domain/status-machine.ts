import type { AccountStatus } from '@kyc/shared';

/** Decisão do KYC depois de traduzida do provedor (Didit) ou do mock. */
export type KycDecision = 'APPROVED' | 'IN_REVIEW' | 'DECLINED';

/** Causa da mudança: a decisão do KYC ou a nova tentativa depois de uma negação (R-STS). */
export type TransitionCause = 'DECISION' | 'RETRY';

export type TransitionResult = 'CHANGE' | 'NO_CHANGE' | 'INVALID';

export function decisionToStatus(decision: KycDecision): AccountStatus {
  switch (decision) {
    case 'APPROVED':
      return 'APROVADA';
    case 'IN_REVIEW':
      return 'EM_ANALISE';
    case 'DECLINED':
      return 'NEGADA';
  }
}

/** R-STS: `APROVADA` é final, e `NEGADA` só reabre pela nova tentativa. */
const DECISION_TRANSITIONS: Readonly<Record<AccountStatus, readonly AccountStatus[]>> = {
  AGUARDANDO_VALIDACAO: ['EM_ANALISE', 'APROVADA', 'NEGADA'],
  EM_ANALISE: ['APROVADA', 'NEGADA'],
  APROVADA: [],
  NEGADA: [],
};

/**
 * Avalia uma mudança de status. O mesmo status pedido de novo não é transição (`NO_CHANGE`), o que faz o webhook
 * e a consulta periódica, com o mesmo resultado, gerarem uma só mudança (R-STS-02).
 */
export function evaluateTransition(
  from: AccountStatus,
  to: AccountStatus,
  cause: TransitionCause,
): TransitionResult {
  if (cause === 'RETRY') return from === 'NEGADA' && to === 'AGUARDANDO_VALIDACAO' ? 'CHANGE' : 'INVALID';
  if (from === to) return 'NO_CHANGE';
  return DECISION_TRANSITIONS[from].includes(to) ? 'CHANGE' : 'INVALID';
}

/** `true` quando a decisão leva a um status final (`APROVADA` ou `NEGADA`). */
export function isFinalDecision(decision: KycDecision): boolean {
  return decision === 'APPROVED' || decision === 'DECLINED';
}
