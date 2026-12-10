import type { Logger } from 'pino';
import { maskTail } from '../../../../platform/observability/mask';
import type { PushMessage, PushSender, PushSendResult } from '../../application/ports';

/** `ADAPTER_PUSH=mock`: só registra em log que enviaria, sem rede (R-PSH-08). O token sai mascarado. */
export class MockPushSender implements PushSender {
  constructor(private readonly logger: Logger) {}

  async send(input: { token: string; message: PushMessage }): Promise<PushSendResult> {
    this.logger.info(
      { tokenTail: maskTail(input.token), type: input.message.data.type },
      'push (mock) would be sent',
    );
    return 'SENT';
  }
}
