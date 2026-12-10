import type { KycDecision } from '../../account/domain/status-machine';

export interface MockPolicy {
  /** Decisão aplicada quando o resultado chega. */
  initial: KycDecision;
  /** Decisão final. Igual à inicial, exceto nos CPFs 8 e 9, que passam por `IN_REVIEW` (FR-09). */
  final: Exclude<KycDecision, 'IN_REVIEW'>;
}

/** Mapa do último dígito do CPF (R-MCK-01). Todo dígito de 0 a 9 leva a exatamente um resultado. */
export function mockPolicyForCpf(cpf: string): MockPolicy {
  const digit = lastDigit(cpf);
  if (digit <= 4) return { initial: 'APPROVED', final: 'APPROVED' };
  if (digit <= 7) return { initial: 'DECLINED', final: 'DECLINED' };
  if (digit === 8) return { initial: 'IN_REVIEW', final: 'APPROVED' };
  return { initial: 'IN_REVIEW', final: 'DECLINED' };
}

function lastDigit(cpf: string): number {
  const digit = Number(cpf.slice(-1));
  if (!Number.isInteger(digit) || cpf.length === 0) throw new Error('cpf must end with a digit');
  return digit;
}
