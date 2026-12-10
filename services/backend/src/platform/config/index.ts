import { envSchema } from './schema';
import { evaluateStartup, type AppEnv, type MockSettings } from './environment';
import { loadFromAws } from './aws-source';
import { buildAuthConfig, type AuthConfig } from './auth';
import {
  buildKycConfig,
  buildNotificationConfig,
  validateKycSettings,
  type KycConfig,
  type NotificationConfig,
} from './kyc';

export interface AppConfig {
  appEnv: AppEnv;
  service: 'api' | 'worker';
  port: number;
  logLevel: string;
  version: string;
  database: { url: string; ssl: boolean; sslCaPath?: string; poolMax: number };
  mocks: MockSettings;
  activeMocks: string[];
  clientIpSource: 'socket' | 'cloudfront';
  registration: RegistrationConfig;
  kyc: KycConfig;
  notification: NotificationConfig;
  auth: AuthConfig;
}

export interface RegistrationConfig {
  phoneCodePepper: string;
  rateLimitPepper: string;
  draftTtlHours: number;
  limits: {
    draftCreatePerIpHour: number;
    cpfDistinctPerIpHour: number;
    accountCreatePerIpHour: number;
    passwordCheckPerDraftHour: number;
  };
  pwnedCheckEnabled: boolean;
  cognito: { userPoolId?: string; clientId?: string; region: string };
}

export class StartupRefusedError extends Error {
  readonly code = 'CONFIG_STARTUP_REFUSED';
  constructor(
    readonly reason: string,
    detail: string,
  ) {
    super(detail);
    this.name = 'StartupRefusedError';
  }
}

/** Fluxo F1, passos 1 a 3. Falha fechada: qualquer problema impede a inicialização (R1.2, SECURITY-15). */
export async function loadConfig(
  source: NodeJS.ProcessEnv = process.env,
  awsLoader: typeof loadFromAws = loadFromAws,
): Promise<AppConfig> {
  let merged: NodeJS.ProcessEnv = { ...source };
  if (source.CONFIG_SOURCE === 'aws') {
    if (!source.AWS_CONFIG_PATH)
      throw new StartupRefusedError('INVALID_CONFIG', 'AWS_CONFIG_PATH is required');
    merged = { ...merged, ...(await awsLoader(source.AWS_CONFIG_PATH, source.AWS_SECRET_ID)) };
  }

  const parsed = envSchema.safeParse(merged);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new StartupRefusedError('INVALID_CONFIG', `invalid configuration fields: ${fields}`);
  }
  const env = parsed.data;
  const mocks: MockSettings = {
    kycMock: env.FLAG_KYC_MOCK,
    phoneCodeSimulated: env.FLAG_PHONE_CODE_SIMULATED,
    adapters: { kyc: env.ADAPTER_KYC, identity: env.ADAPTER_IDENTITY, push: env.ADAPTER_PUSH },
  };

  const decision = evaluateStartup(env.APP_ENV, mocks);
  if (!decision.allowed) throw new StartupRefusedError(decision.reason, decision.detail);
  if (!env.DATABASE_URL) throw new StartupRefusedError('INVALID_CONFIG', 'DATABASE_URL is required');
  // U2-NFR-SEG-04: a API não inicia sem os peppers (falha fechada). O worker não usa os peppers.
  if (env.SERVICE_NAME === 'api' && (!env.PHONE_CODE_PEPPER || !env.RATE_LIMIT_PEPPER)) {
    throw new StartupRefusedError('INVALID_CONFIG', 'PHONE_CODE_PEPPER and RATE_LIMIT_PEPPER are required');
  }
  if (env.PHONE_CODE_PEPPER && env.PHONE_CODE_PEPPER === env.RATE_LIMIT_PEPPER) {
    throw new StartupRefusedError('INVALID_CONFIG', 'PHONE_CODE_PEPPER and RATE_LIMIT_PEPPER must differ');
  }
  if (env.ADAPTER_IDENTITY === 'real' && (!env.COGNITO_USER_POOL_ID || !env.COGNITO_CLIENT_ID)) {
    throw new StartupRefusedError(
      'INVALID_CONFIG',
      'COGNITO_USER_POOL_ID and COGNITO_CLIENT_ID are required for ADAPTER_IDENTITY=real',
    );
  }
  if (env.CLIENT_IP_SOURCE === 'cloudfront' && env.CONFIG_SOURCE !== 'aws') {
    throw new StartupRefusedError(
      'INVALID_CONFIG',
      'CLIENT_IP_SOURCE=cloudfront is only valid with CONFIG_SOURCE=aws',
    );
  }

  const kycProblem = validateKycSettings(env, decision.appEnv);
  if (kycProblem) throw new StartupRefusedError('INVALID_CONFIG', kycProblem);

  return {
    appEnv: decision.appEnv,
    service: env.SERVICE_NAME,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    version: env.APP_VERSION,
    database: {
      url: env.DATABASE_URL,
      ssl: env.DATABASE_SSL,
      sslCaPath: env.DATABASE_SSL_CA_PATH,
      poolMax: env.DB_POOL_MAX ?? (env.SERVICE_NAME === 'api' ? 10 : 5),
    },
    mocks,
    activeMocks: decision.activeMocks,
    clientIpSource: env.CLIENT_IP_SOURCE,
    registration: {
      phoneCodePepper: env.PHONE_CODE_PEPPER ?? '',
      rateLimitPepper: env.RATE_LIMIT_PEPPER ?? '',
      draftTtlHours: env.DRAFT_TTL_HOURS,
      limits: {
        draftCreatePerIpHour: env.RATE_LIMIT_DRAFT_CREATE_PER_IP_HOUR,
        cpfDistinctPerIpHour: env.RATE_LIMIT_CPF_DISTINCT_PER_IP_HOUR,
        accountCreatePerIpHour: env.RATE_LIMIT_ACCOUNT_CREATE_PER_IP_HOUR,
        passwordCheckPerDraftHour: env.RATE_LIMIT_PASSWORD_CHECK_PER_DRAFT_HOUR,
      },
      pwnedCheckEnabled: env.PWNED_CHECK_ENABLED,
      cognito: {
        userPoolId: env.COGNITO_USER_POOL_ID,
        clientId: env.COGNITO_CLIENT_ID,
        region: env.AWS_REGION,
      },
    },
    kyc: buildKycConfig(env),
    notification: buildNotificationConfig(env),
    auth: buildAuthConfig(env),
  };
}

/**
 * Configuração mínima para scripts operacionais (migrações, reprocessamento do outbox): ambiente e banco.
 * Não carrega adapters nem peppers, que esses scripts não usam.
 */
export async function loadDatabaseConfig(
  source: NodeJS.ProcessEnv = process.env,
  awsLoader: typeof loadFromAws = loadFromAws,
): Promise<{ appEnv: AppEnv; database: AppConfig['database'] }> {
  let merged: NodeJS.ProcessEnv = { ...source };
  if (source.CONFIG_SOURCE === 'aws') {
    if (!source.AWS_CONFIG_PATH)
      throw new StartupRefusedError('INVALID_CONFIG', 'AWS_CONFIG_PATH is required');
    merged = { ...merged, ...(await awsLoader(source.AWS_CONFIG_PATH, source.AWS_SECRET_ID)) };
  }
  const decision = evaluateStartup(merged.APP_ENV, {
    kycMock: false,
    phoneCodeSimulated: false,
    adapters: { kyc: 'real', identity: 'real', push: 'real' },
  });
  if (!decision.allowed) throw new StartupRefusedError(decision.reason, decision.detail);
  if (!merged.DATABASE_URL) throw new StartupRefusedError('INVALID_CONFIG', 'DATABASE_URL is required');
  return {
    appEnv: decision.appEnv,
    database: {
      url: merged.DATABASE_URL,
      ssl: merged.DATABASE_SSL === 'true',
      sslCaPath: merged.DATABASE_SSL_CA_PATH,
      poolMax: 1,
    },
  };
}

export { evaluateStartup, KNOWN_ENVIRONMENTS, MOCK_ALLOWED_ENVIRONMENTS } from './environment';
export type { AppEnv, MockSettings } from './environment';
