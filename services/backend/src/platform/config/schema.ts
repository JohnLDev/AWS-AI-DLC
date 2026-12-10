import { z } from 'zod';

const boolFromString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

// R1.4: mocks desligados por padrão. O modo mock só vale com configuração explícita.
const adapterMode = z.enum(['mock', 'real']).default('real');

const emptyToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;
const optionalText = z.preprocess(emptyToUndefined, z.string().trim().min(1).optional());
const positiveInt = (fallback: number) => z.coerce.number().int().min(1).default(fallback);

/** Variáveis de ambiente lidas na inicialização (E1). Segredos nunca têm valor padrão. */
export const envSchema = z.object({
  APP_ENV: z.string().optional(),
  SERVICE_NAME: z.enum(['api', 'worker']).default('api'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  APP_VERSION: z.string().default('dev'),
  CONFIG_SOURCE: z.enum(['env', 'aws']).default('env'),
  AWS_CONFIG_PATH: z.string().optional(),
  AWS_SECRET_ID: z.string().optional(),

  DATABASE_URL: z.string().min(1).optional(),
  DATABASE_SSL: boolFromString,
  DATABASE_SSL_CA_PATH: z.string().optional(),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(50).optional(),

  ADAPTER_KYC: adapterMode,
  ADAPTER_IDENTITY: adapterMode,
  ADAPTER_PUSH: adapterMode,
  FLAG_KYC_MOCK: boolFromString,
  FLAG_PHONE_CODE_SIMULATED: boolFromString,

  // U2: cadastro e credenciais
  CLIENT_IP_SOURCE: z.enum(['socket', 'cloudfront']).default('socket'),
  PHONE_CODE_PEPPER: z.string().min(32).optional(),
  RATE_LIMIT_PEPPER: z.string().min(32).optional(),
  DRAFT_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),
  RATE_LIMIT_DRAFT_CREATE_PER_IP_HOUR: z.coerce.number().int().min(1).default(10),
  RATE_LIMIT_CPF_DISTINCT_PER_IP_HOUR: z.coerce.number().int().min(1).default(20),
  RATE_LIMIT_ACCOUNT_CREATE_PER_IP_HOUR: z.coerce.number().int().min(1).default(5),
  RATE_LIMIT_PASSWORD_CHECK_PER_DRAFT_HOUR: z.coerce.number().int().min(1).default(20),
  PWNED_CHECK_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  COGNITO_USER_POOL_ID: z.string().optional(),
  COGNITO_CLIENT_ID: z.string().optional(),
  AWS_REGION: z.string().default('us-east-1'),

  // U3: KYC e notificação. Uma variável vazia no .env conta como ausente.
  DIDIT_API_KEY: optionalText,
  DIDIT_WEBHOOK_SECRET: optionalText,
  DIDIT_WORKFLOW_ID: optionalText,
  DIDIT_BASE_URL: z.string().url().default('https://verification.didit.me'),
  KYC_POLL_INTERVAL_SECONDS: positiveInt(300),
  KYC_POLL_MIN_AGE_SECONDS: positiveInt(600),
  KYC_POLL_UNFINISHED_AFTER_SECONDS: positiveInt(900),
  KYC_POLL_GIVE_UP_HOURS: positiveInt(24),
  KYC_REVIEW_POLL_LIMIT_HOURS: positiveInt(168),
  KYC_MOCK_REVIEW_DELAY_SECONDS: positiveInt(60),
  KYC_MOCK_RESOLVER_INTERVAL_SECONDS: positiveInt(15),
  KYC_RETRY_WAIT_MONTHS: positiveInt(3),
  KYC_RETRY_WAIT_SECONDS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).optional()),
  KYC_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(3),
  EXPO_ACCESS_TOKEN: optionalText,
  RATE_LIMIT_KYC_SESSION_PER_ACCOUNT_HOUR: positiveInt(5),
  RATE_LIMIT_KYC_SDK_DONE_PER_ACCOUNT_HOUR: positiveInt(20),
  RATE_LIMIT_PUSH_TOKEN_PER_ACCOUNT_HOUR: positiveInt(20),
  RATE_LIMIT_KYC_RETRY_PER_ACCOUNT_HOUR: positiveInt(5),
  RATE_LIMIT_ACCOUNT_READ_PER_ACCOUNT_MINUTE: positiveInt(120),
  RATE_LIMIT_WEBHOOK_PER_ORIGIN_MINUTE: positiveInt(600),
  // U4: acesso. Limites por IP do login e da renovação, e o piso de tempo das respostas de credencial inválida.
  RATE_LIMIT_LOGIN_PER_IP_MINUTE: positiveInt(20),
  RATE_LIMIT_LOGIN_CPF_DISTINCT_PER_IP_HOUR: positiveInt(100),
  RATE_LIMIT_REFRESH_PER_IP_MINUTE: positiveInt(60),
  LOGIN_FAILURE_MIN_MS: z.coerce.number().int().min(0).max(5000).default(600),
});

export type RawEnv = z.infer<typeof envSchema>;
