import { randomUUID } from 'node:crypto';
import { evaluateBirthDate } from '@kyc/shared';
import type { Logger } from 'pino';
import type { Clock } from '../platform/clock';
import { businessError, Errors } from '../platform/http/problem';
import { HOUR_MS, type RateLimiter } from '../platform/rate-limit/limiter';
import {
  CpfAlreadyRegisteredError,
  INITIAL_STATUS,
  type AccountStatus,
  type AccountCreationNextStep,
} from '../modules/account/domain/account';
import type {
  AccountCreationUnitOfWork,
  AccountRepository,
  IdentityIntentRepository,
} from '../modules/account/application/ports';
import type { ConsentService } from '../modules/consent/application/consent-service';
import {
  IdentityPasswordRejectedError,
  IdentityUnavailableError,
  type IdentityProvider,
  type SessionTokens,
} from '../modules/auth/domain/identity';
import type { PasswordPolicy } from '../modules/auth/application/password-policy';
import { missingSteps, validConsents, type Draft } from '../modules/registration/domain/draft';
import { DraftErrors } from '../modules/registration/application/registration-service';
import type { SessionService } from '../modules/auth/application/session-service';

export interface AccountCreationResult {
  accountId: string;
  status: AccountStatus;
  nextStep: AccountCreationNextStep;
  tokens?: SessionTokens;
}

export interface AccountCreationDeps {
  accounts: AccountRepository;
  unitOfWork: AccountCreationUnitOfWork;
  intents: IdentityIntentRepository;
  identity: IdentityProvider;
  /** U4: registra a família do refresh token emitido na criação da conta. Opcional nos testes da U2. */
  sessions?: Pick<SessionService, 'issue'>;
  consents: ConsentService;
  passwordPolicy: PasswordPolicy;
  limiter: RateLimiter;
  clock: Clock;
  logger: Logger;
  limits: { accountCreatePerIpHour: number };
  generateId?: () => string;
}

/** Serviço S1 e fluxo F-U2-4 (CRED-04). */
export class AccountCreationService {
  constructor(private readonly deps: AccountCreationDeps) {}

  async create(draft: Draft, password: string, clientIp: string): Promise<AccountCreationResult> {
    await this.deps.limiter.consume(
      { name: 'account-create:ip', limit: this.deps.limits.accountCreatePerIpHour, windowMs: HOUR_MS },
      clientIp,
    );
    if (draft.completedAt && draft.accountId) return this.retry(draft.accountId, password);

    const current = await this.deps.consents.currentVersions();
    const missing = missingSteps(draft, current);
    if (
      missing.length > 0 ||
      !draft.personalData ||
      !draft.address ||
      !draft.phone ||
      !draft.phoneVerifiedAt
    ) {
      throw businessError(409, 'DRAFT_INCOMPLETE', 'The registration is incomplete.', {
        missingSteps: missing,
      });
    }
    const personal = draft.personalData;
    const birth = evaluateBirthDate(personal.birthDate, this.deps.clock.now());
    if (!birth.ok || !birth.isAdult) throw DraftErrors.underage();
    await this.deps.passwordPolicy.validate(password, { cpf: personal.cpf, birthDate: personal.birthDate });
    if (await this.deps.accounts.existsByCpf(personal.cpf)) throw DraftErrors.cpfAlreadyRegistered();

    const accountId = (this.deps.generateId ?? randomUUID)();
    const now = this.deps.clock.now();
    await this.deps.intents.create(accountId, now);
    try {
      await this.deps.identity.createUser(accountId, password);
    } catch (error) {
      await this.compensate(accountId);
      if (error instanceof IdentityPasswordRejectedError) {
        throw businessError(422, 'WEAK_PASSWORD', 'The password does not meet the rules.', {
          reasons: ['PROVIDER_POLICY'],
        });
      }
      if (error instanceof IdentityUnavailableError) throw Errors.providerUnavailable();
      throw error;
    }

    const records = await this.deps.consents.buildRecords(accountId, validConsents(draft, current));
    try {
      await this.deps.unitOfWork.run(async (tx) => {
        await tx.insertAccount({
          id: accountId,
          personalData: personal,
          address: draft.address!,
          phone: draft.phone!,
          phoneVerifiedAt: draft.phoneVerifiedAt!,
          status: INITIAL_STATUS,
          createdAt: now,
        });
        await tx.insertStatusHistory({
          id: (this.deps.generateId ?? randomUUID)(),
          accountId,
          fromStatus: null,
          toStatus: INITIAL_STATUS,
          origin: 'cadastro',
          eventId: null,
          occurredAt: now,
        });
        await tx.insertConsentRecords(records);
        await tx.completeDraft(draft.id, accountId, now);
        await tx.deleteIdentityIntent(accountId);
      });
    } catch (error) {
      await this.compensate(accountId);
      if (error instanceof CpfAlreadyRegisteredError) throw DraftErrors.cpfAlreadyRegistered();
      throw error;
    }

    const tokens = await this.issueTokens(accountId, password);
    if (tokens) await this.registerSession(accountId, tokens);
    return tokens
      ? { accountId, status: INITIAL_STATUS, nextStep: 'START_KYC', tokens }
      : { accountId, status: INITIAL_STATUS, nextStep: 'SIGN_IN' };
  }

  /** R-ACC-06: repetição segura com o mesmo rascunho e a mesma senha. */
  private async retry(accountId: string, password: string): Promise<AccountCreationResult> {
    const status = await this.deps.accounts.findStatus(accountId);
    if (!status) throw DraftErrors.notFound();
    let tokens: SessionTokens | null;
    try {
      tokens = await this.deps.identity.authenticate(accountId, password);
    } catch {
      throw Errors.providerUnavailable();
    }
    if (!tokens) throw businessError(401, 'INVALID_CREDENTIALS', 'Invalid credentials.');
    await this.registerSession(accountId, tokens);
    return { accountId, status, nextStep: 'START_KYC', tokens };
  }

  /**
   * U4: registra o refresh token numa família, para a renovação e o logout reconhecerem a conta. É um esforço:
   * se falhar, a pessoa continua conectada e a família nasce na primeira renovação (NFR Design, seção 2).
   */
  private async registerSession(accountId: string, tokens: SessionTokens): Promise<void> {
    try {
      await this.deps.sessions?.issue(accountId, tokens);
    } catch (error) {
      this.deps.logger.warn(
        { accountId, errorName: error instanceof Error ? error.name : 'UNKNOWN' },
        'refresh token family not recorded; it is created on the first renewal',
      );
    }
  }
  /** R-ACC-05: se a autenticação falhar, a conta existe e a pessoa entra pelo login. */
  private async issueTokens(accountId: string, password: string): Promise<SessionTokens | null> {
    try {
      return await this.deps.identity.authenticate(accountId, password);
    } catch (error) {
      this.deps.logger.warn(
        { accountId, errorName: error instanceof Error ? error.name : 'UNKNOWN' },
        'token issuance failed',
      );
      return null;
    }
  }

  /** Compensação imediata. Se falhar, a intenção fica para o IdentityReconcileJob. */
  private async compensate(accountId: string): Promise<void> {
    try {
      await this.deps.identity.deleteUser(accountId);
      await this.deps.intents.delete(accountId);
    } catch (error) {
      this.deps.logger.warn(
        {
          code: 'IDENTITY_COMPENSATION_FAILED',
          accountId,
          errorName: error instanceof Error ? error.name : 'UNKNOWN',
        },
        'identity compensation failed; left for reconciliation',
      );
    }
  }
}
