/**
 * Regras R8 (business-rules.md, U1): data de nascimento sem horário, data de hoje no fuso
 * America/Sao_Paulo, maioridade quando a data dos 18 anos é menor ou igual a hoje e
 * 29/02 completa anos em 01/03 nos anos não bissextos (Código Civil, art. 132, § 3º).
 */

export const BRAZIL_TIME_ZONE = 'America/Sao_Paulo';
export const MINIMUM_AGE = 18;

export interface CalendarDate {
  year: number;
  month: number; // 1 a 12
  day: number; // 1 a 31
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
}

/** Converte AAAA-MM-DD em data de calendário. Devolve null para datas inexistentes (ex.: 2026-02-30). */
export function parseIsoDate(value: string): CalendarDate | null {
  const match = ISO_DATE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export function compareDates(a: CalendarDate, b: CalendarDate): number {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

/** Data de hoje no fuso de São Paulo, independente do fuso do servidor ou do aparelho. */
export function todayInBrazil(now: Date): CalendarDate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BRAZIL_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day') };
}

/** Data em que a pessoa completa `years` anos. 29/02 vira 01/03 em ano não bissexto. */
export function anniversary(birth: CalendarDate, years: number): CalendarDate {
  const year = birth.year + years;
  if (birth.month === 2 && birth.day === 29 && !isLeapYear(year)) {
    return { year, month: 3, day: 1 };
  }
  return { year, month: birth.month, day: birth.day };
}

export type BirthDateResult =
  | { ok: true; birthDate: CalendarDate; isAdult: boolean }
  | { ok: false; error: 'INVALID_DATE' | 'FUTURE_DATE' };

export function evaluateBirthDate(value: string, now: Date): BirthDateResult {
  const birthDate = parseIsoDate(value);
  if (!birthDate) return { ok: false, error: 'INVALID_DATE' };
  const today = todayInBrazil(now);
  if (compareDates(birthDate, today) > 0) return { ok: false, error: 'FUTURE_DATE' };
  return { ok: true, birthDate, isAdult: compareDates(anniversary(birthDate, MINIMUM_AGE), today) <= 0 };
}

export function isAdult(birthDate: CalendarDate, today: CalendarDate): boolean {
  return compareDates(anniversary(birthDate, MINIMUM_AGE), today) <= 0;
}
