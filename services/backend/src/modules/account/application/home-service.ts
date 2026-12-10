import { businessError, Errors } from '../../../platform/http/problem';
import { firstName } from '../domain/first-name';
import type { AccountRepository } from './ports';

/** Tela inicial (AUT-06, R-HOM): só a conta aprovada, só o primeiro nome. */
export class HomeService {
  constructor(private readonly accounts: Pick<AccountRepository, 'findHome'>) {}

  async getHome(accountId: string): Promise<{ firstName: string | null }> {
    const home = await this.accounts.findHome(accountId);
    if (!home) throw Errors.unauthorized();
    if (home.status !== 'APROVADA') {
      throw businessError(
        403,
        'ACCOUNT_NOT_APPROVED',
        'The home screen is only available to approved accounts.',
      );
    }
    return { firstName: firstName(home.fullName) };
  }
}
