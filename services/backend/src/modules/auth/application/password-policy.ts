import { checkPasswordRules, type PasswordContext } from '@kyc/shared';
import type { Logger } from 'pino';
import { businessError } from '../../../platform/http/problem';
import { emitMetric } from '../../../platform/observability/metrics';
import type { BreachedPasswordChecker } from '../domain/identity';

/** R-PWD-01 a R-PWD-06 (U2). A senha nunca é registrada em log. */
export class PasswordPolicy {
  constructor(
    private readonly checker: BreachedPasswordChecker,
    private readonly logger: Logger,
  ) {}

  async validate(password: string, context: PasswordContext): Promise<void> {
    const reasons = checkPasswordRules(password, context);
    if (reasons.length > 0)
      throw businessError(422, 'WEAK_PASSWORD', 'The password does not meet the rules.', { reasons });
    const check = await this.checker.check(password);
    if (check.result === 'BREACHED') {
      throw businessError(
        422,
        'BREACHED_PASSWORD',
        'This password appeared in data breaches. Choose another one.',
      );
    }
    if (check.result === 'SKIPPED' && check.reason !== 'DISABLED') {
      // U2-NFR-CON-01: o cadastro segue; o evento fica registrado e alimenta o alarme.
      this.logger.warn({ code: 'PWNED_CHECK_UNAVAILABLE', reason: check.reason }, 'PWNED_CHECK_UNAVAILABLE');
      emitMetric(this.logger, 'PwnedCheckSkipped', 1, 'Count', { Reason: check.reason });
    }
  }
}
