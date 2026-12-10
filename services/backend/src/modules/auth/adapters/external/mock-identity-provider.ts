import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { SignJWT, generateKeyPair, jwtVerify, type CryptoKey } from 'jose';
import {
  InvalidTokenError,
  type AccessClaims,
  type IdentityProvider,
  type RefreshedTokens,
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
interface MockRefreshToken {
  username: string;
  /** Fim da validade, contado do login: a rotação não a estende (FR-12). */
  expiresAt: number;
  replacedAt: number | null;
  revoked: boolean;
}
export interface MockIdentityOptions {
  /** Tolerância para repetir um refresh token já substituído (padrão 10 s, como no Cognito). */
  graceMs?: number;
  /** Rotação de refresh token ligada (padrão). Desligada, a renovação não devolve novo refresh token. */
  rotation?: boolean;
}
export const MOCK_GRACE_MS = 10_000;

/**
 * Mock do Cognito para o ambiente local (R-AUT-03, U2-NFR-SEG-06): usuários só em memória, senha com scrypt
 * e JWT RS256 com chave gerada na inicialização, nunca gravada em disco. Bloqueado fora de local e workshop
 * pela trava de mock da U1.
 */
export class MockIdentityProvider implements IdentityProvider {
  private readonly users = new Map<string, MockUser>();
  readonly refreshTokens = new Map<string, MockRefreshToken>();
  private readonly graceMs: number;
  private readonly rotation: boolean;

  private constructor(
    private readonly privateKey: CryptoKey,
    private readonly publicKey: CryptoKey,
    private readonly now: () => number,
    /** Hash fictício: o usuário inexistente faz o mesmo trabalho de scrypt que o existente (U4-NFR-SEG-03). */
    private readonly dummy: MockUser,
    options: MockIdentityOptions,
  ) {
    this.graceMs = options.graceMs ?? MOCK_GRACE_MS;
    this.rotation = options.rotation ?? true;
  }

  static async create(
    now: () => number = () => Date.now(),
    options: MockIdentityOptions = {},
  ): Promise<MockIdentityProvider> {
    const { privateKey, publicKey } = await generateKeyPair('RS256', { modulusLength: 2048 });
    const salt = randomBytes(16);
    const dummy = { salt, hash: await scrypt(randomBytes(16).toString('hex'), salt, 64, SCRYPT) };
    return new MockIdentityProvider(privateKey, publicKey, now, dummy, options);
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
    const candidate = user ?? this.dummy;
    const hash = await scrypt(password, candidate.salt, 64, SCRYPT);
    if (!user || !timingSafeEqual(hash, user.hash)) return null;
    const accessToken = await this.signAccess(username);
    const refreshToken = this.newRefreshToken(username, this.now() + REFRESH_TTL_SECONDS * 1000);
    return { accessToken, refreshToken, accessExpiresIn: ACCESS_TTL_SECONDS };
  }

  private async signAccess(username: string): Promise<string> {
    const nowSeconds = Math.floor(this.now() / 1000);
    return new SignJWT({ token_use: 'access', client_id: MOCK_CLIENT_ID })
      .setProtectedHeader({ alg: 'RS256', kid: 'mock-key' })
      .setSubject(username)
      .setIssuer(MOCK_ISSUER)
      .setIssuedAt(nowSeconds)
      .setExpirationTime(nowSeconds + ACCESS_TTL_SECONDS)
      .sign(this.privateKey);
  }

  private newRefreshToken(username: string, expiresAt: number): string {
    const token = randomBytes(32).toString('base64url');
    this.refreshTokens.set(token, { username, expiresAt, replacedAt: null, revoked: false });
    return token;
  }

  /**
   * Renovação com rotação, como o Cognito: o token usado é substituído e continua válido só pela tolerância, o novo
   * herda o fim da validade original, e token revogado, vencido, desconhecido ou fora da tolerância é recusado.
   */
  async refresh(refreshToken: string): Promise<RefreshedTokens | null> {
    const record = this.refreshTokens.get(refreshToken);
    const now = this.now();
    if (!record || record.revoked || record.expiresAt <= now || !this.users.has(record.username)) return null;
    if (record.replacedAt !== null && now - record.replacedAt > this.graceMs) return null;
    const accessToken = await this.signAccess(record.username);
    if (!this.rotation) return { accessToken, accessExpiresIn: ACCESS_TTL_SECONDS };
    record.replacedAt ??= now;
    const next = this.newRefreshToken(record.username, record.expiresAt);
    return { accessToken, accessExpiresIn: ACCESS_TTL_SECONDS, refreshToken: next };
  }

  async revoke(refreshToken: string): Promise<void> {
    const record = this.refreshTokens.get(refreshToken);
    if (record) record.revoked = true;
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
