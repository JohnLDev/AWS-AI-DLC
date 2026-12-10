import fc from 'fast-check';
import { cpfFromBase } from '../../src/testing';
import { daysInMonth, type CalendarDate } from '../../src/age';

/** Geradores de domínio reutilizáveis (PBT-07). */
export const cpfBaseArb = fc
  .array(fc.integer({ min: 0, max: 9 }), { minLength: 9, maxLength: 9 })
  .filter((digits) => new Set(digits).size > 1);

export const validCpfArb = cpfBaseArb.map(cpfFromBase);

export const calendarDateArb = (minYear = 1900, maxYear = 2100): fc.Arbitrary<CalendarDate> =>
  fc
    .record({ year: fc.integer({ min: minYear, max: maxYear }), month: fc.integer({ min: 1, max: 12 }) })
    .chain(({ year, month }) =>
      fc.integer({ min: 1, max: daysInMonth(year, month) }).map((day) => ({ year, month, day })),
    );

/** Inclui datas de fronteira: 29/02 e virada de ano. */
export const birthDateArb: fc.Arbitrary<CalendarDate> = fc.oneof(
  calendarDateArb(1900, 2100),
  fc.integer({ min: 1900, max: 2096 }).map((y) => ({ year: y - (y % 4), month: 2, day: 29 })),
  fc.integer({ min: 1900, max: 2100 }).map((year) => ({ year, month: 12, day: 31 })),
);
