import type { DraftStep } from './api';

export const TOTAL_STEPS = 6;

export type OnboardingRoute =
  | '/onboarding/personal-data'
  | '/onboarding/address'
  | '/onboarding/phone'
  | '/onboarding/phone-code'
  | '/onboarding/password'
  | '/onboarding/consents';

/** Etapa do backend para a tela do app (R-DRF-06). */
export const STEP_ROUTES: Record<DraftStep, OnboardingRoute> = {
  PERSONAL_DATA: '/onboarding/personal-data',
  ADDRESS: '/onboarding/address',
  PHONE: '/onboarding/phone',
  PHONE_CODE: '/onboarding/phone-code',
  PASSWORD: '/onboarding/password',
  CONSENTS: '/onboarding/consents',
};

export function routeForStep(step: string | undefined): OnboardingRoute {
  return STEP_ROUTES[step as DraftStep] ?? STEP_ROUTES.PERSONAL_DATA;
}
