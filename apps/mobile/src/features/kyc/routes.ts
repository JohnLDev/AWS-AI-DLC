import type { NextStep } from '@kyc/shared';

export type KycRoute = '/kyc/start' | '/kyc/waiting' | '/kyc/in-review' | '/kyc/declined' | '/home';

/** Mapa do `nextStep` para a rota (frontend-components.md). Função total sobre os 7 valores. */
export function routeForNextStep(nextStep: NextStep): KycRoute {
  switch (nextStep) {
    case 'START_KYC':
      return '/kyc/start';
    case 'WAIT_RESULT':
      return '/kyc/waiting';
    case 'IN_REVIEW':
      return '/kyc/in-review';
    case 'HOME':
      return '/home';
    case 'DECLINED_RETRY_LATER':
    case 'DECLINED_CAN_RETRY':
    case 'DECLINED_FINAL':
      return '/kyc/declined';
  }
}
