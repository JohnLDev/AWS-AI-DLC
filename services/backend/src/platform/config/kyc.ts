import type { RawEnv } from './schema';

/** Configuração do KYC e das notificações (U3). Nenhum valor secreto aparece em mensagens de erro. */

export interface DiditConfig {
  apiKey?: string;
  webhookSecret?: string;
  workflowId?: string;
  baseUrl: string;
}

export interface KycConfig {
  didit: DiditConfig;
  pollIntervalSeconds: number;
  pollMinAgeSeconds: number;
  pollUnfinishedAfterSeconds: number;
  pollGiveUpHours: number;
  reviewPollLimitHours: number;
  mockReviewDelaySeconds: number;
  mockResolverIntervalSeconds: number;
  retry: { waitMonths: number; waitSeconds?: number; maxRetries: number };
  limits: {
    sessionPerAccountHour: number;
    sdkDonePerAccountHour: number;
    retryPerAccountHour: number;
    accountReadPerAccountMinute: number;
    webhookPerOriginMinute: number;
  };
}

export interface NotificationConfig {
  expoAccessToken?: string;
  limits: { pushTokenPerAccountHour: number };
}

export const DIDIT_HOST = 'verification.didit.me';
export const WEBHOOK_SECRET_MIN_LENGTH = 32;
/** Ambientes em que valores de teste (mock, prazo em segundos, outro endereço) são aceitos. */
const TEST_ENVIRONMENTS: readonly string[] = ['local', 'workshop'];

export function buildKycConfig(env: RawEnv): KycConfig {
  return {
    didit: {
      apiKey: env.DIDIT_API_KEY,
      webhookSecret: env.DIDIT_WEBHOOK_SECRET,
      workflowId: env.DIDIT_WORKFLOW_ID,
      baseUrl: env.DIDIT_BASE_URL.replace(/\/+$/, ''),
    },
    pollIntervalSeconds: env.KYC_POLL_INTERVAL_SECONDS,
    pollMinAgeSeconds: env.KYC_POLL_MIN_AGE_SECONDS,
    pollUnfinishedAfterSeconds: env.KYC_POLL_UNFINISHED_AFTER_SECONDS,
    pollGiveUpHours: env.KYC_POLL_GIVE_UP_HOURS,
    reviewPollLimitHours: env.KYC_REVIEW_POLL_LIMIT_HOURS,
    mockReviewDelaySeconds: env.KYC_MOCK_REVIEW_DELAY_SECONDS,
    mockResolverIntervalSeconds: env.KYC_MOCK_RESOLVER_INTERVAL_SECONDS,
    retry: {
      waitMonths: env.KYC_RETRY_WAIT_MONTHS,
      waitSeconds: env.KYC_RETRY_WAIT_SECONDS,
      maxRetries: env.KYC_MAX_RETRIES,
    },
    limits: {
      sessionPerAccountHour: env.RATE_LIMIT_KYC_SESSION_PER_ACCOUNT_HOUR,
      sdkDonePerAccountHour: env.RATE_LIMIT_KYC_SDK_DONE_PER_ACCOUNT_HOUR,
      retryPerAccountHour: env.RATE_LIMIT_KYC_RETRY_PER_ACCOUNT_HOUR,
      accountReadPerAccountMinute: env.RATE_LIMIT_ACCOUNT_READ_PER_ACCOUNT_MINUTE,
      webhookPerOriginMinute: env.RATE_LIMIT_WEBHOOK_PER_ORIGIN_MINUTE,
    },
  };
}

export function buildNotificationConfig(env: RawEnv): NotificationConfig {
  return {
    expoAccessToken: env.EXPO_ACCESS_TOKEN,
    limits: { pushTokenPerAccountHour: env.RATE_LIMIT_PUSH_TOKEN_PER_ACCOUNT_HOUR },
  };
}

/**
 * Regras de inicialização da U3 (R-CFG-01 e R-CFG-04, U3-NFR-SEG-03). Devolve a primeira violação, ou null.
 * A mensagem cita só o nome da variável, nunca o valor.
 */
export function validateKycSettings(env: RawEnv, appEnv: string): string | null {
  const realProvider = env.ADAPTER_KYC === 'real';
  if (realProvider) {
    if (!env.DIDIT_API_KEY) return 'DIDIT_API_KEY is required for ADAPTER_KYC=real';
    if (!env.DIDIT_WORKFLOW_ID) return 'DIDIT_WORKFLOW_ID is required for ADAPTER_KYC=real';
    if (env.SERVICE_NAME === 'api' && !env.DIDIT_WEBHOOK_SECRET) {
      return 'DIDIT_WEBHOOK_SECRET is required for ADAPTER_KYC=real';
    }
  }
  if (env.DIDIT_WEBHOOK_SECRET && env.DIDIT_WEBHOOK_SECRET.length < WEBHOOK_SECRET_MIN_LENGTH) {
    return `DIDIT_WEBHOOK_SECRET must have at least ${WEBHOOK_SECRET_MIN_LENGTH} characters`;
  }
  const baseUrlProblem = diditBaseUrlProblem(env.DIDIT_BASE_URL, appEnv);
  if (baseUrlProblem) return baseUrlProblem;
  if (env.KYC_RETRY_WAIT_SECONDS !== undefined && !TEST_ENVIRONMENTS.includes(appEnv)) {
    return 'KYC_RETRY_WAIT_SECONDS is only accepted in local and workshop';
  }
  return null;
}

/** Só `https`, e fora dos ambientes de teste só o domínio da Didit (a API key não vai para outro destino). */
export function diditBaseUrlProblem(baseUrl: string, appEnv: string): string | null {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return 'DIDIT_BASE_URL must be a valid URL';
  }
  if (url.protocol !== 'https:') return 'DIDIT_BASE_URL must use https';
  if (!TEST_ENVIRONMENTS.includes(appEnv) && url.hostname !== DIDIT_HOST) {
    return `DIDIT_BASE_URL must be https://${DIDIT_HOST} outside local and workshop`;
  }
  return null;
}
