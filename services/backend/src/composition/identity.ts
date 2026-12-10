import type { AppConfig } from '../platform/config';
import { CognitoIdentityProvider } from '../modules/auth/adapters/external/cognito-identity-provider';
import { MockIdentityProvider } from '../modules/auth/adapters/external/mock-identity-provider';
import type { IdentityProvider } from '../modules/auth/domain/identity';

/** ADAPTER_IDENTITY=mock só passa pela trava de mock da U1 em local e workshop. */
export async function createIdentityProvider(config: AppConfig): Promise<IdentityProvider> {
  if (config.mocks.adapters.identity === 'mock') return MockIdentityProvider.create();
  const { userPoolId, clientId, region } = config.registration.cognito;
  if (!userPoolId || !clientId) throw new Error('Cognito settings are required');
  return new CognitoIdentityProvider({ userPoolId, clientId, region });
}
