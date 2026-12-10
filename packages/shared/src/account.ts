/** Tipos da conta usados pelo app e pelo backend (U3, domain-entities.md E13). */

export const ACCOUNT_STATUSES = ['AGUARDANDO_VALIDACAO', 'EM_ANALISE', 'APROVADA', 'NEGADA'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export function isAccountStatus(value: unknown): value is AccountStatus {
  return typeof value === 'string' && (ACCOUNT_STATUSES as readonly string[]).includes(value);
}

/** Próximo passo da pessoa, calculado pelo backend (R-ACC-02). */
export const NEXT_STEPS = [
  'START_KYC',
  'WAIT_RESULT',
  'IN_REVIEW',
  'HOME',
  'DECLINED_RETRY_LATER',
  'DECLINED_CAN_RETRY',
  'DECLINED_FINAL',
] as const;
export type NextStep = (typeof NEXT_STEPS)[number];

export function isNextStep(value: unknown): value is NextStep {
  return typeof value === 'string' && (NEXT_STEPS as readonly string[]).includes(value);
}

/** Resposta de `GET /v1/accounts/me`. Não leva nome, CPF nem dados de contato. */
export interface AccountView {
  accountId: string;
  status: AccountStatus;
  nextStep: NextStep;
  /** Só em `DECLINED_RETRY_LATER`: ISO 8601 em UTC. */
  retryAvailableAt?: string;
  /** Novas tentativas que ainda restam (3 menos o contador). */
  retriesLeft: number;
  /** Verdadeiro quando a consulta periódica desistiu e a pessoa pode validar de novo (R-REC-05). */
  resultDelayed: boolean;
}

/** Máximo de novas tentativas depois de uma negação (FR-16). */
export const MAX_KYC_RETRIES = 3;
