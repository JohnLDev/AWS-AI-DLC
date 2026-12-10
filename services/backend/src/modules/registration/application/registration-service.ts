import { randomUUID } from 'node:crypto';
import { evaluateBirthDate, type Address, type DocumentType, type PersonalData } from '@kyc/shared';
import type { Logger } from 'pino';
import type { Clock } from '../../../platform/clock';
import { businessError } from '../../../platform/http/problem';
import { emitMetric } from '../../../platform/observability/metrics';
import { HOUR_MS, type RateLimiter } from '../../../platform/rate-limit/limiter';
import type { ConsentCatalog } from '../../consent/application/consent-service';
import {
  generateDraftToken,
  hashDraftToken,
  newDraft,
  toDraftView,
  touch,
  type Draft,
  type DraftView,
} from '../domain/draft';
import {
  PHONE_CODE,
  applyVerification,
  codeMatches,
  generatePhoneCode,
  hashPhoneCode,
  nextAllowedRequest,
} from '../domain/phone-code';
import type { AccountLookup, DraftRepository, PhoneCodeRepository, PhoneCodeSender } from './ports';

export interface RegistrationDeps {
  drafts: DraftRepository;
  codes: PhoneCodeRepository;
  accounts: AccountLookup;
  consents: ConsentCatalog;
  limiter: RateLimiter;
  codeSender: PhoneCodeSender;
  clock: Clock;
  logger: Logger;
  config: {
    draftTtlHours: number;
    phoneCodeSimulated: boolean;
    phoneCodePepper: string;
    limits: { draftCreatePerIpHour: number; cpfDistinctPerIpHour: number };
  };
}

export const DraftErrors = {
  notFound: () => businessError(404, 'DRAFT_NOT_FOUND', 'The registration draft was not found.'),
  cpfAlreadyRegistered: () =>
    businessError(
      409,
      'CPF_ALREADY_REGISTERED',
      'If you already have an account, sign in with CPF and password.',
    ),
  underage: () => businessError(422, 'UNDERAGE', 'You must be at least 18 years old.'),
  invalidBirthDate: () => businessError(422, 'INVALID_BIRTH_DATE', 'The birth date is invalid.'),
  documentNotCurrent: () =>
    businessError(422, 'DOCUMENT_VERSION_NOT_CURRENT', 'The document version is not the current one.'),
};

/** Casos de uso do rascunho (CAD-01 a CAD-05, CRED-02). */
export class RegistrationService {
  constructor(private readonly deps: RegistrationDeps) {}

  private async view(draft: Draft): Promise<DraftView> {
    return toDraftView(draft, await this.deps.consents.currentVersions());
  }

  private async save(draft: Draft): Promise<Draft> {
    const updated = touch(draft, this.deps.clock.now(), this.deps.config.draftTtlHours);
    await this.deps.drafts.update(updated);
    return updated;
  }

  /** R-DRF-02: token inválido, expirado ou concluído recebem a mesma resposta. */
  async resolve(token: string | undefined, options: { allowCompleted?: boolean } = {}): Promise<Draft> {
    if (!token || token.length > 200) throw DraftErrors.notFound();
    const draft = await this.deps.drafts.findByTokenHash(hashDraftToken(token));
    if (!draft) throw DraftErrors.notFound();
    if (draft.completedAt) {
      if (options.allowCompleted) return draft;
      throw DraftErrors.notFound();
    }
    if (draft.expiresAt.getTime() <= this.deps.clock.now().getTime()) throw DraftErrors.notFound();
    return draft;
  }

  async startDraft(clientIp: string): Promise<{ draftToken: string; view: DraftView }> {
    await this.deps.limiter.consume(
      { name: 'draft-create:ip', limit: this.deps.config.limits.draftCreatePerIpHour, windowMs: HOUR_MS },
      clientIp,
    );
    const token = generateDraftToken();
    const draft = newDraft(
      randomUUID(),
      hashDraftToken(token),
      this.deps.clock.now(),
      this.deps.config.draftTtlHours,
    );
    await this.deps.drafts.create(draft);
    return { draftToken: token, view: await this.view(draft) };
  }

  getDraft(draft: Draft): Promise<DraftView> {
    return this.view(draft);
  }

  /** F-U2-1. */
  async savePersonalData(draft: Draft, data: PersonalData, clientIp: string): Promise<DraftView> {
    const birth = evaluateBirthDate(data.birthDate, this.deps.clock.now());
    if (!birth.ok) throw DraftErrors.invalidBirthDate();
    if (!birth.isAdult) throw DraftErrors.underage();
    if (data.cpf !== draft.personalData?.cpf) {
      await this.deps.limiter.consumeDistinct(
        { name: 'cpf-distinct:ip', limit: this.deps.config.limits.cpfDistinctPerIpHour, windowMs: HOUR_MS },
        clientIp,
        data.cpf,
      );
    }
    if (await this.deps.accounts.existsByCpf(data.cpf)) throw DraftErrors.cpfAlreadyRegistered();
    return this.view(await this.save({ ...draft, personalData: data }));
  }

  async saveAddress(draft: Draft, address: Address): Promise<DraftView> {
    return this.view(await this.save({ ...draft, address }));
  }

  /** F-U2-2, pedir o código. */
  async requestPhoneCode(
    draft: Draft,
    phone: string,
  ): Promise<{ expiresAt: string; resendAvailableAt: string }> {
    const now = this.deps.clock.now();
    const stats = await this.deps.codes.stats(draft.id, phone, now);
    const retryAt = nextAllowedRequest({ now, ...stats });
    if (retryAt) {
      emitMetric(this.deps.logger, 'RateLimited', 1, 'Count', { Limit: 'phone-code' });
      throw businessError(429, 'RATE_LIMITED', 'Too many requests. Try again later.', {
        retryAt: retryAt.toISOString(),
      });
    }
    // R-PHN-07: trocar o celular exige confirmar de novo.
    const changed = draft.phone !== phone;
    const updated = await this.save({
      ...draft,
      phone,
      phoneVerifiedAt: changed ? null : draft.phoneVerifiedAt,
    });
    const code = generatePhoneCode(this.deps.config.phoneCodeSimulated);
    const expiresAt = new Date(now.getTime() + PHONE_CODE.ttlMs);
    await this.deps.codes.replaceActive(
      {
        id: randomUUID(),
        draftId: updated.id,
        phone,
        codeHash: hashPhoneCode(this.deps.config.phoneCodePepper, updated.id, code),
        attempts: 0,
        expiresAt,
        consumedAt: null,
        invalidatedAt: null,
        createdAt: now,
      },
      now,
    );
    await this.deps.codeSender.send(phone, code);
    return {
      expiresAt: expiresAt.toISOString(),
      resendAvailableAt: new Date(now.getTime() + PHONE_CODE.resendIntervalMs).toISOString(),
    };
  }

  /** F-U2-2, confirmar o código. */
  async verifyPhoneCode(draft: Draft, code: string): Promise<DraftView> {
    const now = this.deps.clock.now();
    const pepper = this.deps.config.phoneCodePepper;
    const outcome = await this.deps.codes.verifyAtomically(draft.id, (record) =>
      applyVerification(record, record ? codeMatches(pepper, record, code) : false, now),
    );
    switch (outcome.kind) {
      case 'OK':
        return this.view(await this.save({ ...draft, phoneVerifiedAt: now }));
      case 'WRONG_CODE':
        throw businessError(422, 'WRONG_CODE', 'The code is incorrect.', {
          attemptsLeft: outcome.attemptsLeft,
        });
      case 'TOO_MANY_ATTEMPTS':
        emitMetric(this.deps.logger, 'PhoneCodeTooManyAttempts', 1);
        throw businessError(422, 'TOO_MANY_ATTEMPTS', 'Too many wrong attempts. Request a new code.');
      case 'EXPIRED':
        throw businessError(410, 'CODE_EXPIRED', 'The code has expired. Request a new code.');
      case 'NO_ACTIVE_CODE':
        throw businessError(422, 'NO_ACTIVE_CODE', 'There is no active code. Request a new code.');
    }
  }

  /** F-U2-3 (R-CON-03): só a versão vigente; o horário é o do servidor. */
  async saveConsents(
    draft: Draft,
    acceptances: { documentType: DocumentType; documentVersion: string }[],
  ): Promise<DraftView> {
    const current = await this.deps.consents.currentVersions();
    if (acceptances.some((a) => current[a.documentType] !== a.documentVersion))
      throw DraftErrors.documentNotCurrent();
    const acceptedAt = this.deps.clock.now().toISOString();
    const replaced = new Set(acceptances.map((a) => a.documentType));
    const consents = [
      ...draft.consents.filter((c) => !replaced.has(c.documentType)),
      ...acceptances.map((a) => ({
        documentType: a.documentType,
        documentVersion: a.documentVersion,
        acceptedAt,
      })),
    ];
    return this.view(await this.save({ ...draft, consents }));
  }

  /** R-DRF-05: "Recomeçar cadastro". */
  async discard(draft: Draft): Promise<void> {
    await this.deps.drafts.delete(draft.id);
  }
}
