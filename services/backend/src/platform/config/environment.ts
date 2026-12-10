/**
 * R1 (business-rules.md, U1): ambientes permitidos e trava de mock.
 * Quando um ambiente `production` for criado, ele entra em KNOWN_ENVIRONMENTS, mas não em MOCK_ALLOWED_ENVIRONMENTS.
 */
export const KNOWN_ENVIRONMENTS = ['local', 'workshop'] as const;
export const MOCK_ALLOWED_ENVIRONMENTS: readonly string[] = ['local', 'workshop'];

export type AppEnv = (typeof KNOWN_ENVIRONMENTS)[number];

export interface MockSettings {
  kycMock: boolean;
  phoneCodeSimulated: boolean;
  adapters: { kyc: 'mock' | 'real'; identity: 'mock' | 'real'; push: 'mock' | 'real' };
}

export type StartupDecision =
  | { allowed: true; appEnv: AppEnv; activeMocks: string[] }
  | { allowed: false; reason: 'INVALID_APP_ENV' | 'MOCK_NOT_ALLOWED'; detail: string };

export function activeMocks(settings: MockSettings): string[] {
  const mocks: string[] = [];
  if (settings.kycMock) mocks.push('FLAG_KYC_MOCK');
  if (settings.phoneCodeSimulated) mocks.push('FLAG_PHONE_CODE_SIMULATED');
  for (const [name, mode] of Object.entries(settings.adapters)) {
    if (mode === 'mock') mocks.push(`ADAPTER_${name.toUpperCase()}`);
  }
  return mocks;
}

export function evaluateStartup(
  appEnv: string | undefined,
  settings: MockSettings,
  rules: { knownEnvironments: readonly string[]; mockAllowedEnvironments: readonly string[] } = {
    knownEnvironments: KNOWN_ENVIRONMENTS,
    mockAllowedEnvironments: MOCK_ALLOWED_ENVIRONMENTS,
  },
): StartupDecision {
  if (appEnv === undefined || !rules.knownEnvironments.includes(appEnv)) {
    return {
      allowed: false,
      reason: 'INVALID_APP_ENV',
      detail: `APP_ENV must be one of ${rules.knownEnvironments.join(', ')}`,
    };
  }
  const mocks = activeMocks(settings);
  if (mocks.length > 0 && !rules.mockAllowedEnvironments.includes(appEnv)) {
    return {
      allowed: false,
      reason: 'MOCK_NOT_ALLOWED',
      detail: `mocks not allowed in ${appEnv}: ${mocks.join(', ')}`,
    };
  }
  return { allowed: true, appEnv: appEnv as AppEnv, activeMocks: mocks };
}
