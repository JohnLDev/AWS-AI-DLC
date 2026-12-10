import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

/** R-PHN-02 a R-PHN-08 (U2). */
export const PHONE_CODE = {
  digits: 6,
  ttlMs: 10 * 60 * 1000,
  maxAttempts: 5,
  resendIntervalMs: 60 * 1000,
  perPhonePerHour: 5,
  perDraftPerDay: 10,
  simulatedCode: '000000',
} as const;

export interface PhoneCodeRecord {
  id: string;
  draftId: string;
  phone: string;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  invalidatedAt: Date | null;
  createdAt: Date;
}

export type VerifyOutcome =
  | { kind: 'OK' }
  | { kind: 'WRONG_CODE'; attemptsLeft: number }
  | { kind: 'TOO_MANY_ATTEMPTS' }
  | { kind: 'EXPIRED' }
  | { kind: 'NO_ACTIVE_CODE' };

export function generatePhoneCode(simulated: boolean): string {
  return simulated
    ? PHONE_CODE.simulatedCode
    : String(randomInt(0, 10 ** PHONE_CODE.digits)).padStart(PHONE_CODE.digits, '0');
}

/** HMAC-SHA256 com pepper do servidor: o código não pode ser descoberto a partir do banco (E2). */
export function hashPhoneCode(pepper: string, draftId: string, code: string): string {
  return createHmac('sha256', pepper).update(`${draftId}:${code}`).digest('hex');
}

/** R-PHN-06: comparação em tempo constante. */
export function codeMatches(
  pepper: string,
  record: Pick<PhoneCodeRecord, 'draftId' | 'codeHash'>,
  code: string,
): boolean {
  const expected = Buffer.from(record.codeHash, 'hex');
  const actual = Buffer.from(hashPhoneCode(pepper, record.draftId, code), 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function isActive(record: PhoneCodeRecord): boolean {
  return record.consumedAt === null && record.invalidatedAt === null;
}

/** Ciclo de vida do código (R-PHN-04). Função pura: devolve o resultado e o novo estado do código. */
export function applyVerification(
  record: PhoneCodeRecord | null,
  matches: boolean,
  now: Date,
): { outcome: VerifyOutcome; next: PhoneCodeRecord | null } {
  if (!record || !isActive(record)) return { outcome: { kind: 'NO_ACTIVE_CODE' }, next: record };
  if (now.getTime() >= record.expiresAt.getTime()) return { outcome: { kind: 'EXPIRED' }, next: record };
  if (matches) return { outcome: { kind: 'OK' }, next: { ...record, consumedAt: now } };
  const attempts = record.attempts + 1;
  if (attempts >= PHONE_CODE.maxAttempts) {
    return { outcome: { kind: 'TOO_MANY_ATTEMPTS' }, next: { ...record, attempts, invalidatedAt: now } };
  }
  return {
    outcome: { kind: 'WRONG_CODE', attemptsLeft: PHONE_CODE.maxAttempts - attempts },
    next: { ...record, attempts },
  };
}

/** R-PHN-05: devolve o horário a partir do qual um novo código pode ser pedido, ou null se já pode. */
export function nextAllowedRequest(input: {
  now: Date;
  lastCreatedAt: Date | null;
  sentToPhoneLastHour: number;
  sentForDraftLastDay: number;
  oldestToPhoneLastHour: Date | null;
  oldestForDraftLastDay: Date | null;
}): Date | null {
  const candidates: number[] = [];
  if (
    input.lastCreatedAt &&
    input.now.getTime() - input.lastCreatedAt.getTime() < PHONE_CODE.resendIntervalMs
  ) {
    candidates.push(input.lastCreatedAt.getTime() + PHONE_CODE.resendIntervalMs);
  }
  if (input.sentToPhoneLastHour >= PHONE_CODE.perPhonePerHour && input.oldestToPhoneLastHour) {
    candidates.push(input.oldestToPhoneLastHour.getTime() + 60 * 60 * 1000);
  }
  if (input.sentForDraftLastDay >= PHONE_CODE.perDraftPerDay && input.oldestForDraftLastDay) {
    candidates.push(input.oldestForDraftLastDay.getTime() + 24 * 60 * 60 * 1000);
  }
  return candidates.length ? new Date(Math.max(...candidates)) : null;
}
