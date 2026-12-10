import { envSchema } from './schema';
import { evaluateStartup, type AppEnv, type MockSettings } from './environment';
import { loadFromAws } from './aws-source';

export interface AppConfig {
  appEnv: AppEnv;
  service: 'api' | 'worker';
  port: number;
  logLevel: string;
  version: string;
  database: { url: string; ssl: boolean; sslCaPath?: string; poolMax: number };
  mocks: MockSettings;
  activeMocks: string[];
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
  };
}

export { evaluateStartup, KNOWN_ENVIRONMENTS, MOCK_ALLOWED_ENVIRONMENTS } from './environment';
export type { AppEnv, MockSettings } from './environment';
