import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { SignJWT, generateKeyPair, jwtVerify, type CryptoKey } from 'jose';
import {
  InvalidTokenError,
  type AccessClaims,
  type IdentityProvider,
  type SessionTokens,
} from '../../domain/identity';

const scrypt = promisify(scryptCb) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: object,
) => Promise<Buffer>;

export const MOCK_ISSUER = 'urn:kyc:mock-identity';
export const MOCK_CLIENT_ID = 'kyc-mock-client';
export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60;
const SCRYPT = { N: 16384, r: 8, p: 1 } as const;

interface MockUser {
  salt: Buffer;
  hash: Buffer;
}

/**
 * Mock do Cognito para o ambiente local (R-AUT-03, U2-NFR-SEG-06): usuários só em memória, senha com scrypt
 * e JWT RS256 com chave gerada na inicialização, nunca gravada em disco. Bloqueado fora de local e workshop
 * pela trava de mock da U1.
 */
export class MockIdentityProvider implements IdentityProvider {
  private readonly users = new Map<string, MockUser>();
  readonly refreshTokens = new Map<string, { username: string; expiresAt: number }>();

  private constructor(
    private readonly privateKey: CryptoKey,
    private readonly publicKey: CryptoKey,
    private readonly now: () => number,
  ) {}

  static async create(now: () => number = () => Date.now()): Promise<MockIdentityProvider> {
    const { privateKey, publicKey } = await generateKeyPair('RS256', { modulusLength: 2048 });
    return new MockIdentityProvider(privateKey, publicKey, now);
  }

  async createUser(username: string, password: string): Promise<void> {
    if (this.users.has(username)) throw new Error('user already exists');
    const salt = randomBytes(16);
    this.users.set(username, { salt, hash: await scrypt(password, salt, 64, SCRYPT) });
  }

  async deleteUser(username: string): Promise<void> {
    this.users.delete(username);
  }

  hasUser(username: string): boolean {
    return this.users.has(username);
  }

  async authenticate(username: string, password: string): Promise<SessionTokens | null> {
    const user = this.users.get(username);
    if (!user) return null;
    const hash = await scrypt(password, user.salt, 64, SCRYPT);
    if (!timingSafeEqual(hash, user.hash)) return null;
    return this.issue(username);
  }

  private async issue(username: string): Promise<SessionTokens> {
    const nowSeconds = Math.floor(this.now() / 1000);
    const accessToken = await new SignJWT({ token_use: 'access', client_id: MOCK_CLIENT_ID })
      .setProtectedHeader({ alg: 'RS256', kid: 'mock-key' })
      .setSubject(username)
      .setIssuer(MOCK_ISSUER)
      .setIssuedAt(nowSeconds)
      .setExpirationTime(nowSeconds + ACCESS_TTL_SECONDS)
      .sign(this.privateKey);
    const refreshToken = randomBytes(32).toString('base64url');
    this.refreshTokens.set(refreshToken, { username, expiresAt: this.now() + REFRESH_TTL_SECONDS * 1000 });
    return { accessToken, refreshToken, accessExpiresIn: ACCESS_TTL_SECONDS };
  }

  async verifyAccessToken(token: string): Promise<AccessClaims> {
    try {
      const { payload } = await jwtVerify(token, this.publicKey, {
        issuer: MOCK_ISSUER,
        algorithms: ['RS256'],
        clockTolerance: 30,
        currentDate: new Date(this.now()),
      });
      if (payload.token_use !== 'access' || payload.client_id !== MOCK_CLIENT_ID || !payload.sub)
        throw new InvalidTokenError();
      return { accountId: payload.sub, issuedAt: payload.iat ?? 0, expiresAt: payload.exp ?? 0 };
    } catch (error) {
      if (error instanceof InvalidTokenError) throw error;
      throw new InvalidTokenError(error instanceof Error ? error.name : 'invalid token');
    }
  }
}
