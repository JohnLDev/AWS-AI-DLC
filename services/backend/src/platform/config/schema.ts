import { z } from 'zod';

const boolFromString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

// R1.4: mocks desligados por padrão. O modo mock só vale com configuração explícita.
const adapterMode = z.enum(['mock', 'real']).default('real');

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
});

export type RawEnv = z.infer<typeof envSchema>;
