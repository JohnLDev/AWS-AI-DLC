import { ACCOUNT_STATUSES, MAX_KYC_RETRIES, NEXT_STEPS, isAccountStatus, isNextStep } from '../../src';

describe('tipos da conta (U3)', () => {
  it('lista os 4 status e os 7 próximos passos do Functional Design', () => {
    expect(ACCOUNT_STATUSES).toEqual(['AGUARDANDO_VALIDACAO', 'EM_ANALISE', 'APROVADA', 'NEGADA']);
    expect(NEXT_STEPS).toEqual([
      'START_KYC',
      'WAIT_RESULT',
      'IN_REVIEW',
      'HOME',
      'DECLINED_RETRY_LATER',
      'DECLINED_CAN_RETRY',
      'DECLINED_FINAL',
    ]);
    expect(MAX_KYC_RETRIES).toBe(3);
  });

  it('reconhece só os valores exatos, com maiúsculas', () => {
    expect(isAccountStatus('APROVADA')).toBe(true);
    expect(isAccountStatus('aprovada')).toBe(false);
    expect(isAccountStatus(undefined)).toBe(false);
    expect(isNextStep('WAIT_RESULT')).toBe(true);
    expect(isNextStep('SIGN_IN')).toBe(false);
    expect(isNextStep(3)).toBe(false);
  });
});
