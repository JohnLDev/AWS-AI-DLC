import type { Logger } from 'pino';
import type { PhoneCodeSender } from '../../application/ports';

/**
 * R-PHN-08: no workshop nenhum SMS é enviado e o código é sempre 000000. O código nunca aparece em log
 * (SECURITY-03).
 */
export class SimulatedPhoneCodeSender implements PhoneCodeSender {
  constructor(private readonly logger: Logger) {}

  async send(): Promise<void> {
    this.logger.info({ simulated: true }, 'phone code issued (simulated, no SMS sent)');
  }
}

/** R-PHN-09: o envio real de SMS está fora do escopo do workshop. O processo não inicia sem a simulação. */
export function createPhoneCodeSender(simulated: boolean, logger: Logger): PhoneCodeSender {
  if (!simulated) {
    throw new Error(
      'real SMS sending is not implemented; set FLAG_PHONE_CODE_SIMULATED=true (local or workshop only)',
    );
  }
  return new SimulatedPhoneCodeSender(logger);
}
