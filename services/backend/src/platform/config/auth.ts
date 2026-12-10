import type { RawEnv } from './schema';

/** Configuração do acesso (U4): limites por IP e piso de tempo das respostas de credencial inválida. */
export interface AuthConfig {
  limits: {
    loginPerIpMinute: number;
    loginCpfDistinctPerIpHour: number;
    refreshPerIpMinute: number;
  };
  /** Piso de tempo, em ms, antes de responder `INVALID_CREDENTIALS` (U4-NFR-SEG-03). */
  loginFailureMinMs: number;
}

export function buildAuthConfig(env: RawEnv): AuthConfig {
  return {
    limits: {
      loginPerIpMinute: env.RATE_LIMIT_LOGIN_PER_IP_MINUTE,
      loginCpfDistinctPerIpHour: env.RATE_LIMIT_LOGIN_CPF_DISTINCT_PER_IP_HOUR,
      refreshPerIpMinute: env.RATE_LIMIT_REFRESH_PER_IP_MINUTE,
    },
    loginFailureMinMs: env.LOGIN_FAILURE_MIN_MS,
  };
}
