import { randomUUID } from 'node:crypto';
import type { Clock } from '../../src/platform/clock';
import { RateLimiter } from '../../src/platform/rate-limit/limiter';
import { MemoryRateLimitStore } from '../../src/platform/rate-limit/repository';
import { SAMPLE_DOCUMENTS } from '../../src/migrations/002_registration';
import { sha256Hex, type StoredConsentRecord } from '../../src/modules/consent/domain/record';
import { ConsentService, type ConsentDocument } from '../../src/modules/consent/application/consent-service';
import type { Draft } from '../../src/modules/registration/domain/draft';
import type { PhoneCodeRecord, VerifyOutcome } from '../../src/modules/registration/domain/phone-code';
import type {
  DraftRepository,
  PhoneCodeRepository,
  PhoneCodeStats,
} from '../../src/modules/registration/application/ports';
import { RegistrationService } from '../../src/modules/registration/application/registration-service';
import {
  CpfAlreadyRegisteredError,
  type AccountStatus,
  type NewAccount,
  type StatusHistoryEntry,
} from '../../src/modules/account/domain/account';
import type {
  AccountCreationTx,
  AccountCreationUnitOfWork,
  AccountRepository,
  IdentityIntentRepository,
} from '../../src/modules/account/application/ports';
import { MockIdentityProvider } from '../../src/modules/auth/adapters/external/mock-identity-provider';
import { PasswordPolicy } from '../../src/modules/auth/application/password-policy';
import type { BreachCheckResult, BreachedPasswordChecker } from '../../src/modules/auth/domain/identity';
import { AccountCreationService } from '../../src/services/account-creation-service';
import { memoryLogger, TEST_PHONE_PEPPER, TEST_RATE_PEPPER } from '../helpers';

export class MutableClock implements Clock {
  constructor(public current = new Date('2026-12-10T12:00:00.000Z')) {}
  now() {
    return new Date(this.current);
  }
  advance(ms: number) {
    this.current = new Date(this.current.getTime() + ms);
  }
}

export class MemoryDrafts implements DraftRepository {
  readonly rows = new Map<string, Draft>();
  async create(draft: Draft) {
    this.rows.set(draft.id, structuredClone(draft));
  }
  async findByTokenHash(hash: string) {
    return structuredClone([...this.rows.values()].find((d) => d.tokenHash === hash) ?? null);
  }
  async update(draft: Draft) {
    this.rows.set(draft.id, structuredClone(draft));
  }
  async delete(id: string) {
    this.rows.delete(id);
  }
  async deleteExpired(now: Date, completedBefore: Date, limit: number) {
    let n = 0;
    for (const d of [...this.rows.values()]) {
      if (n >= limit) break;
      if ((!d.completedAt && d.expiresAt <= now) || (d.completedAt && d.completedAt < completedBefore)) {
        this.rows.delete(d.id);
        n += 1;
      }
    }
    return n;
  }
}

export class MemoryCodes implements PhoneCodeRepository {
  readonly rows: PhoneCodeRecord[] = [];
  async stats(draftId: string, phone: string, now: Date): Promise<PhoneCodeStats> {
    const hourAgo = now.getTime() - 3_600_000;
    const dayAgo = now.getTime() - 86_400_000;
    const byPhone = this.rows.filter((r) => r.phone === phone && r.createdAt.getTime() > hourAgo);
    const byDraft = this.rows.filter((r) => r.draftId === draftId && r.createdAt.getTime() > dayAgo);
    const mine = this.rows
      .filter((r) => r.draftId === draftId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const oldest = (list: PhoneCodeRecord[]) =>
      list.length ? new Date(Math.min(...list.map((r) => r.createdAt.getTime()))) : null;
    return {
      lastCreatedAt: mine[0]?.createdAt ?? null,
      sentToPhoneLastHour: byPhone.length,
      oldestToPhoneLastHour: oldest(byPhone),
      sentForDraftLastDay: byDraft.length,
      oldestForDraftLastDay: oldest(byDraft),
    };
  }
  async replaceActive(record: PhoneCodeRecord, now: Date) {
    for (const r of this.rows)
      if (r.draftId === record.draftId && !r.consumedAt && !r.invalidatedAt) r.invalidatedAt = now;
    this.rows.push({ ...record });
  }
  async verifyAtomically(
    draftId: string,
    decide: (r: PhoneCodeRecord | null) => { outcome: VerifyOutcome; next: PhoneCodeRecord | null },
  ) {
    const active = this.rows
      .filter((r) => r.draftId === draftId && !r.consumedAt && !r.invalidatedAt)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    const { outcome, next } = decide(active ? { ...active } : null);
    if (active && next) Object.assign(active, next);
    return outcome;
  }
}

export class MemoryAccounts implements AccountRepository, AccountCreationUnitOfWork {
  readonly accounts = new Map<string, NewAccount>();
  readonly history: StatusHistoryEntry[] = [];
  readonly consentRecords: StoredConsentRecord[] = [];
  failNextTransaction: Error | null = null;
  constructor(
    private readonly drafts: MemoryDrafts,
    private readonly intents: MemoryIntents,
  ) {}
  async existsByCpf(cpf: string) {
    return [...this.accounts.values()].some((a) => a.personalData.cpf === cpf);
  }
  async findIdByCpf(cpf: string) {
    return [...this.accounts.values()].find((a) => a.personalData.cpf === cpf)?.id ?? null;
  }
  async findStatus(id: string): Promise<AccountStatus | null> {
    return this.accounts.get(id)?.status ?? null;
  }
  async findState(id: string) {
    const account = this.accounts.get(id);
    return account ? { id, status: account.status, retryCount: 0 } : null;
  }
  async findHome(id: string) {
    const account = this.accounts.get(id);
    return account ? { status: account.status, fullName: account.personalData.fullName } : null;
  }
  async lastDeclinedAt(id: string): Promise<Date | null> {
    const declined = this.history.filter((e) => e.accountId === id && e.toStatus === 'NEGADA');
    return declined.length ? new Date(Math.max(...declined.map((e) => e.occurredAt.getTime()))) : null;
  }
  /** Transação simulada: aplica tudo no fim; se algo falhar, nada é aplicado. */
  async run<T>(work: (tx: AccountCreationTx) => Promise<T>): Promise<T> {
    const staged: Array<() => void> = [];
    const tx: AccountCreationTx = {
      insertAccount: async (a) => {
        if ([...this.accounts.values()].some((x) => x.personalData.cpf === a.personalData.cpf))
          throw new CpfAlreadyRegisteredError();
        staged.push(() => this.accounts.set(a.id, a));
      },
      insertStatusHistory: async (e) => void staged.push(() => this.history.push(e)),
      insertConsentRecords: async (r) => void staged.push(() => this.consentRecords.push(...r)),
      completeDraft: async (draftId, accountId, now) =>
        void staged.push(() => {
          const d = this.drafts.rows.get(draftId);
          if (d)
            this.drafts.rows.set(draftId, {
              ...d,
              completedAt: now,
              accountId,
              personalData: null,
              address: null,
              phone: null,
              phoneVerifiedAt: null,
              consents: [],
            });
        }),
      deleteIdentityIntent: async (id) => void staged.push(() => this.intents.rows.delete(id)),
    };
    const result = await work(tx);
    if (this.failNextTransaction) {
      const error = this.failNextTransaction;
      this.failNextTransaction = null;
      throw error;
    }
    staged.forEach((apply) => apply());
    return result;
  }
}

export class MemoryIntents implements IdentityIntentRepository {
  readonly rows = new Map<string, { createdAt: Date; failedAttempts: number }>();
  async create(id: string, now: Date) {
    this.rows.set(id, { createdAt: now, failedAttempts: 0 });
  }
  async delete(id: string) {
    this.rows.delete(id);
  }
  async findStale(before: Date, limit: number) {
    return [...this.rows.entries()]
      .filter(([, v]) => v.createdAt < before)
      .slice(0, limit)
      .map(([accountId, v]) => ({ accountId, failedAttempts: v.failedAttempts }));
  }
  async recordFailure(id: string) {
    const row = this.rows.get(id);
    if (!row) return 0;
    row.failedAttempts += 1;
    return row.failedAttempts;
  }
}

export const DOCUMENTS: ConsentDocument[] = SAMPLE_DOCUMENTS.map((d) => ({
  documentType: d.document_type,
  version: d.version,
  title: d.title,
  content: d.content,
  contentHash: sha256Hex(d.content),
}));

export class StubBreachChecker implements BreachedPasswordChecker {
  next: BreachCheckResult = { result: 'CLEAR' };
  async check() {
    return this.next;
  }
}

export const GOOD_PASSWORD = 'cavalo azul bateria grampo';

/** Monta U2 inteira em memória: os testes de caso de uso percorrem os cenários Gherkin sem banco. */
export async function buildU2(
  options: { simulated?: boolean; limits?: Partial<Record<string, number>> } = {},
) {
  const clock = new MutableClock();
  const { logger, lines, text } = memoryLogger();
  const drafts = new MemoryDrafts();
  const codes = new MemoryCodes();
  const intents = new MemoryIntents();
  const accounts = new MemoryAccounts(drafts, intents);
  const store = new MemoryRateLimitStore();
  const limiter = new RateLimiter(store, TEST_RATE_PEPPER, logger, () => clock.now());
  const documents = [...DOCUMENTS];
  const consents = new ConsentService(
    {
      listCurrent: async () => documents,
      find: async (type, version) =>
        documents.find((d) => d.documentType === type && d.version === version) ?? null,
    },
    { findById: async (id) => accounts.consentRecords.find((r) => r.id === id) ?? null },
    randomUUID,
  );
  const sentCodes: string[] = [];
  const limits = {
    draftCreatePerIpHour: 10,
    cpfDistinctPerIpHour: 20,
    accountCreatePerIpHour: 5,
    passwordCheckPerDraftHour: 20,
    ...options.limits,
  };
  const registration = new RegistrationService({
    drafts,
    codes,
    accounts,
    consents,
    limiter,
    codeSender: { send: async (_phone, code) => void sentCodes.push(code) },
    clock,
    logger,
    config: {
      draftTtlHours: 168,
      phoneCodeSimulated: options.simulated ?? true,
      phoneCodePepper: TEST_PHONE_PEPPER,
      limits,
    },
  });
  const breach = new StubBreachChecker();
  const passwordPolicy = new PasswordPolicy(breach, logger);
  const identity = await MockIdentityProvider.create(() => clock.now().getTime());
  const accountCreation = new AccountCreationService({
    accounts,
    unitOfWork: accounts,
    intents,
    identity,
    consents,
    passwordPolicy,
    limiter,
    clock,
    logger,
    limits,
  });
  return {
    clock,
    logger,
    lines,
    text,
    drafts,
    codes,
    intents,
    accounts,
    store,
    limiter,
    consents,
    documents,
    registration,
    breach,
    passwordPolicy,
    identity,
    accountCreation,
    sentCodes,
  };
}

export const ANA = {
  fullName: 'Ana Souza',
  cpf: '52998224725',
  birthDate: '1990-03-15',
  email: 'ana@example.com',
  monthlyIncomeCents: 500000,
};

export const ADDRESS = {
  cep: '01310100',
  street: 'Av. Paulista',
  number: '1000',
  complement: undefined,
  district: 'Bela Vista',
  city: 'São Paulo',
  uf: 'SP' as const,
};

/** Leva um rascunho até a etapa de aceites. */
export async function completeDraft(u2: Awaited<ReturnType<typeof buildU2>>, data = ANA, ip = '203.0.113.1') {
  const { draftToken } = await u2.registration.startDraft(ip);
  let draft = await u2.registration.resolve(draftToken);
  await u2.registration.savePersonalData(draft, data, ip);
  draft = await u2.registration.resolve(draftToken);
  await u2.registration.saveAddress(draft, ADDRESS);
  draft = await u2.registration.resolve(draftToken);
  await u2.registration.requestPhoneCode(draft, '+5511912345678');
  draft = await u2.registration.resolve(draftToken);
  await u2.registration.verifyPhoneCode(draft, '000000');
  draft = await u2.registration.resolve(draftToken);
  await u2.registration.saveConsents(draft, [
    { documentType: 'TERMS_OF_USE', documentVersion: '1.0.0' },
    { documentType: 'PRIVACY_POLICY', documentVersion: '1.0.0' },
  ]);
  return { token: draftToken, draft: await u2.registration.resolve(draftToken) };
}
