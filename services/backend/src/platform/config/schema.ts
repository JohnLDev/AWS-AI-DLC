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
});

export type RawEnv = z.infer<typeof envSchema>;
