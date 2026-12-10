import type { Logger } from 'pino';
import { emitMetric } from './metrics';

/**
 * Métricas do KYC (NFR Design, seção 7). Sem dimensão de conta, CPF ou token: só valores de uma lista fechada.
 */
export function kycMetrics(logger: Logger) {
  return {
    // Operação (alarmes)
    webhookRejected: (reason: string) =>
      emitMetric(logger, 'WebhookRejected', 1, 'Count', { Reason: reason }),
    invalidTransition: () => emitMetric(logger, 'InvalidTransition', 1),
    resultOverdue: () => emitMetric(logger, 'KycResultOverdue', 1),
    providerUnavailable: () => emitMetric(logger, 'KycProviderUnavailable', 1),
    providerAuthFailed: (status: number) =>
      emitMetric(logger, 'KycProviderAuthFailed', 1, 'Count', { Status: String(status) }),
    pushFailed: () => emitMetric(logger, 'PushFailed', 1),
    pushSent: () => emitMetric(logger, 'PushSent', 1),
    // Negócio
    sessionStarted: (provider: string) =>
      emitMetric(logger, 'KycSessionStarted', 1, 'Count', { Provider: provider }),
    sdkCompleted: () => emitMetric(logger, 'KycSdkCompleted', 1),
    decision: (decision: string, origin: string) =>
      emitMetric(logger, 'KycDecision', 1, 'Count', { Decision: decision, Origin: origin }),
    timeToDecision: (decision: string, seconds: number) =>
      emitMetric(logger, 'KycTimeToDecisionSeconds', Math.max(0, Math.round(seconds)), 'Seconds', {
        Decision: decision,
      }),
    retryRequested: () => emitMetric(logger, 'KycRetryRequested', 1),
    sessionEnded: (providerStatus: string) =>
      emitMetric(logger, 'KycSessionEnded', 1, 'Count', { ProviderStatus: providerStatus }),
  };
}

export type KycMetrics = ReturnType<typeof kycMetrics>;
