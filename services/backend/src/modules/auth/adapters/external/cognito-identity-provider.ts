import {
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminInitiateAuthCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  GetTokensFromRefreshTokenCommand,
  RevokeTokenCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { IPolicy } from 'cockatiel';
import { TransientError, cognitoPolicy } from '../../../../platform/resilience/policies';
import {
  IdentityPasswordRejectedError,
  IdentityUnavailableError,
  InvalidTokenError,
  type AccessClaims,
  type IdentityProvider,
  type RefreshedTokens,
  type SessionTokens,
} from '../../domain/identity';

export interface CognitoSettings {
  userPoolId: string;
  clientId: string;
  region: string;
}

type Sender = Pick<CognitoIdentityProviderClient, 'send'>;

const TRANSIENT_NAMES = new Set([
  'TooManyRequestsException',
  'ThrottlingException',
  'InternalErrorException',
  'ServiceUnavailable',
]);

/** Respostas do Cognito que significam "refresh token recusado" (vencido, revogado, reusado ou desconhecido). */
const REFUSED_REFRESH = new Set([
  'NotAuthorizedException',
  'UserNotFoundException',
  'RefreshTokenReuseException',
  'UnauthorizedException',
]);
function errorName(error: unknown): string {
  return (error as { name?: string } | undefined)?.name ?? 'UnknownError';
}

function isTransient(error: unknown): boolean {
  const status = (error as { $metadata?: { httpStatusCode?: number } } | undefined)?.$metadata
    ?.httpStatusCode;
  return TRANSIENT_NAMES.has(errorName(error)) || (status !== undefined && status >= 500);
}

/**
 * Adapter real do Cognito (infrastructure-design.md, U2): nome de usuário UUID, sem e-mail ou SMS do Cognito,
 * login pelo fluxo de administrador. Ativado com ADAPTER_IDENTITY=real, depois da U1b.
 */
export class CognitoIdentityProvider implements IdentityProvider {
  private readonly issuer: string;
  private readonly jwks: JWTVerifyGetKey;

  constructor(
    private readonly settings: CognitoSettings,
    private readonly client: Sender = new CognitoIdentityProviderClient({ region: settings.region }),
    private readonly policy: IPolicy = cognitoPolicy(),
    jwks?: JWTVerifyGetKey,
  ) {
    this.issuer = `https://cognito-idp.${settings.region}.amazonaws.com/${settings.userPoolId}`;
    // U2-NFR-SEG-03: JWKS em cache, recarregado no máximo a cada 30 s quando aparece um `kid` novo.
    this.jwks =
      jwks ??
      createRemoteJWKSet(new URL(`${this.issuer}/.well-known/jwks.json`), { cooldownDuration: 30_000 });
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await this.policy.execute(async () => {
        try {
          return await fn();
        } catch (error) {
          if (isTransient(error)) throw new TransientError(errorName(error));
          throw error;
        }
      });
    } catch (error) {
      if (
        error instanceof TransientError ||
        errorName(error) === 'TaskCancelledError' ||
        errorName(error) === 'BrokenCircuitError'
      ) {
        throw new IdentityUnavailableError(error);
      }
      throw error;
    }
  }

  async createUser(username: string, password: string): Promise<void> {
    try {
      await this.call(() =>
        this.client.send(
          new AdminCreateUserCommand({
            UserPoolId: this.settings.userPoolId,
            Username: username,
            MessageAction: 'SUPPRESS',
          }),
        ),
      );
      await this.call(() =>
        this.client.send(
          new AdminSetUserPasswordCommand({
            UserPoolId: this.settings.userPoolId,
            Username: username,
            Password: password,
            Permanent: true,
          }),
        ),
      );
    } catch (error) {
      if (errorName(error) === 'InvalidPasswordException') throw new IdentityPasswordRejectedError();
      throw error;
    }
  }

  async deleteUser(username: string): Promise<void> {
    try {
      await this.call(() =>
        this.client.send(
          new AdminDeleteUserCommand({ UserPoolId: this.settings.userPoolId, Username: username }),
        ),
      );
    } catch (error) {
      if (errorName(error) === 'UserNotFoundException') return;
      throw error;
    }
  }

  async authenticate(username: string, password: string): Promise<SessionTokens | null> {
    try {
      const output = await this.call(() =>
        this.client.send(
          new AdminInitiateAuthCommand({
            UserPoolId: this.settings.userPoolId,
            ClientId: this.settings.clientId,
            AuthFlow: 'ADMIN_USER_PASSWORD_AUTH',
            AuthParameters: { USERNAME: username, PASSWORD: password },
          }),
        ),
      );
      const result = output.AuthenticationResult;
      if (!result?.AccessToken || !result.RefreshToken) return null;
      return {
        accessToken: result.AccessToken,
        refreshToken: result.RefreshToken,
        accessExpiresIn: result.ExpiresIn ?? 900,
      };
    } catch (error) {
      if (errorName(error) === 'NotAuthorizedException' || errorName(error) === 'UserNotFoundException')
        return null;
      throw error;
    }
  }

  /**
   * Renovação com `GetTokensFromRefreshToken`, exigida pela rotação de refresh token (U4-NFR-SEG-07). Sem rotação
   * ligada no app client, o Cognito não devolve novo refresh token e o antigo continua valendo.
   */
  async refresh(refreshToken: string): Promise<RefreshedTokens | null> {
    try {
      const output = await this.call(() =>
        this.client.send(
          new GetTokensFromRefreshTokenCommand({
            ClientId: this.settings.clientId,
            RefreshToken: refreshToken,
          }),
        ),
      );
      const result = output.AuthenticationResult;
      if (!result?.AccessToken) return null;
      return {
        accessToken: result.AccessToken,
        accessExpiresIn: result.ExpiresIn ?? 900,
        ...(result.RefreshToken ? { refreshToken: result.RefreshToken } : {}),
      };
    } catch (error) {
      if (REFUSED_REFRESH.has(errorName(error))) return null;
      throw error;
    }
  }
  /** Idempotente: token já revogado, vencido ou desconhecido conta como sucesso. */
  async revoke(refreshToken: string): Promise<void> {
    try {
      await this.call(() =>
        this.client.send(new RevokeTokenCommand({ ClientId: this.settings.clientId, Token: refreshToken })),
      );
    } catch (error) {
      if (REFUSED_REFRESH.has(errorName(error)) || errorName(error) === 'InvalidParameterException') return;
      throw error;
    }
  }
  async verifyAccessToken(token: string): Promise<AccessClaims> {
    try {
      const { payload } = await jwtVerify(token, this.jwks, {
        issuer: this.issuer,
        algorithms: ['RS256'],
        clockTolerance: 30,
      });
      if (payload.token_use !== 'access' || payload.client_id !== this.settings.clientId || !payload.sub)
        throw new InvalidTokenError();
      return { accountId: payload.sub, issuedAt: payload.iat ?? 0, expiresAt: payload.exp ?? 0 };
    } catch (error) {
      if (error instanceof InvalidTokenError) throw error;
      throw new InvalidTokenError(errorName(error));
    }
  }
}
