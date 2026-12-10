import type { KycDecision } from '../../account/domain/status-machine';

/** O que o adapter devolve depois de traduzir o status do provedor (R-WHK-06). */
export type ProviderOutcome =
  | { kind: 'DECISION'; decision: KycDecision }
  | { kind: 'SESSION_ENDED' }
  | { kind: 'PENDING' }
  | { kind: 'IGNORED' };

/**
 * Status da Didit: textos exatos, com maiúsculas e espaços. `Kyc Expired` tem um só "K" maiúsculo.
 * Qualquer valor desconhecido é ignorado, nunca adivinhado.
 */
export function outcomeFromDiditStatus(status: string): ProviderOutcome {
  switch (status) {
    case 'Approved':
      return { kind: 'DECISION', decision: 'APPROVED' };
    case 'Declined':
      return { kind: 'DECISION', decision: 'DECLINED' };
    case 'In Review':
      return { kind: 'DECISION', decision: 'IN_REVIEW' };
    case 'Abandoned':
    case 'Expired':
      return { kind: 'SESSION_ENDED' };
    case 'Not Started':
    case 'In Progress':
      return { kind: 'PENDING' };
    default:
      // Resubmitted, Kyc Expired, Awaiting User e valores novos.
      return { kind: 'IGNORED' };
  }
}
