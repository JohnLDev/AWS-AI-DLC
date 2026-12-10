import type { Logger } from 'pino';
import { emitMetric } from './metrics';

/**
 * Métricas do acesso (U4, NFR Design seção 6). Sem dimensão de conta, CPF, IP ou token: só valores de uma lista fechada.
 */
export function authMetrics(logger: Logger) {
  return {
    loginSucceeded: () => emitMetric(logger, 'LoginSucceeded', 1),
    loginFailed: () => emitMetric(logger, 'LoginFailed', 1),
    loginLocked: (level: number) => emitMetric(logger, 'LoginLocked', 1, 'Count', { Level: String(level) }),
    loginReservationReleased: () => emitMetric(logger, 'LoginReservationReleased', 1),
    refreshSucceeded: () => emitMetric(logger, 'RefreshSucceeded', 1),
    refreshReuseDetected: () => emitMetric(logger, 'RefreshReuseDetected', 1),
    logoutRevokeFailed: () => emitMetric(logger, 'LogoutRevokeFailed', 1),
  };
}

export type AuthMetrics = ReturnType<typeof authMetrics>;
