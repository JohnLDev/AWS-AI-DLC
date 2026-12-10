import { z } from 'zod';
import { ACCOUNT_STATUSES, type AccountStatus } from '@kyc/shared';
import type { Logger } from 'pino';
import type { Clock } from '../../../platform/clock';
import { Errors } from '../../../platform/http/problem';
import type { KycMetrics } from '../../../platform/observability/kyc-metrics';
import { maskTail } from '../../../platform/observability/mask';
import { HOUR_MS, type RateLimiter } from '../../../platform/rate-limit/limiter';
import type { OutboxConsumer, OutboxEventRecord } from '../../../platform/outbox/types';
import { PUSH_MESSAGE, isExpoPushToken, shouldNotify, type PushPlatform } from '../domain/push';
import type { PushSender, PushTokenRepository } from './ports';

export const ACCOUNT_STATUS_CHANGED = 'AccountStatusChanged';

const payloadSchema = z.object({
  accountId: z.string().min(1),
  from: z.enum(ACCOUNT_STATUSES),
  to: z.enum(ACCOUNT_STATUSES),
});

export interface NotificationServiceDeps {
  tokens: PushTokenRepository;
  sender: PushSender;
  limiter: RateLimiter;
  clock: Clock;
  logger: Logger;
  metrics: KycMetrics;
  limits: { pushTokenPerAccountHour: number };
}

/** Token de push (NOT-01) e envio do aviso quando a análise termina (NOT-02). */
export class NotificationService {
  constructor(private readonly deps: NotificationServiceDeps) {}

  /** R-PSH-01 e 02. A conta vem do token. O `accountId` do corpo só é conferido. */
  async registerPushToken(
    accountId: string,
    input: { token: string; platform: PushPlatform; accountId?: string },
  ): Promise<void> {
    if (input.accountId !== undefined && input.accountId !== accountId) throw Errors.forbidden();
    if (!isExpoPushToken(input.token)) {
      throw Errors.validation([{ field: 'token', code: 'INVALID_PUSH_TOKEN' }]);
    }
    await this.deps.limiter.consume(
      { name: 'push-token:account', limit: this.deps.limits.pushTokenPerAccountHour, windowMs: HOUR_MS },
      accountId,
    );
    await this.deps.tokens.upsertMovingToken(
      { accountId, token: input.token, platform: input.platform },
      this.deps.clock.now(),
    );
  }

  /** R-PSH-04: a U4 chama no logout. Sem token também é sucesso. */
  async removePushToken(accountId: string): Promise<void> {
    await this.deps.tokens.deleteByAccount(accountId);
  }

  /** Consumidor de `AccountStatusChanged` (R-PSH-05 a 07). Falha de envio lança erro, e o outbox repete. */
  async handleAccountStatusChanged(event: OutboxEventRecord): Promise<void> {
    const parsed = payloadSchema.safeParse(event.payload);
    if (!parsed.success) {
      // Evento fora do formato é defeito de código: repetir não ajuda.
      this.deps.logger.error(
        { code: 'PUSH_EVENT_INVALID', eventId: event.id },
        'status change event is malformed',
      );
      return;
    }
    const { accountId, from, to } = parsed.data;
    if (!shouldNotify(from as AccountStatus, to as AccountStatus)) return;

    const record = await this.deps.tokens.findByAccount(accountId);
    if (!record) return;

    try {
      const result = await this.deps.sender.send({ token: record.token, message: PUSH_MESSAGE });
      if (result === 'DEVICE_NOT_REGISTERED') {
        await this.deps.tokens.deleteByAccount(accountId);
        this.deps.logger.info(
          { tokenTail: maskTail(record.token) },
          'push token removed: device not registered',
        );
        return;
      }
      this.deps.metrics.pushSent();
    } catch (error) {
      this.deps.metrics.pushFailed();
      this.deps.logger.warn(
        {
          code: 'PUSH_FAILED',
          errorName: error instanceof Error ? error.name : 'UNKNOWN',
          tokenTail: maskTail(record.token),
        },
        'push could not be sent',
      );
      throw error;
    }
  }

  consumer(): OutboxConsumer {
    return (event) => this.handleAccountStatusChanged(event);
  }
}
