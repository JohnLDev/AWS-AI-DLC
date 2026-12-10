import fc from 'fast-check';
import { compareDates, isAdult, isLeapYear, type CalendarDate } from '../../src/age';
import { birthDateArb, calendarDateArb } from './arbitraries';

/** Oráculo (PBT-05): implementação simples por ano, mês e dia, independente de `anniversary`. */
function oracleIsAdult(birth: CalendarDate, today: CalendarDate): boolean {
  let age = today.year - birth.year;
  let birthMonth = birth.month;
  let birthDay = birth.day;
  if (birth.month === 2 && birth.day === 29 && !isLeapYear(today.year)) {
    birthMonth = 3;
    birthDay = 1;
  }
  if (today.month < birthMonth || (today.month === birthMonth && today.day < birthDay)) age -= 1;
  return age >= 18;
}

function nextDay(d: CalendarDate): CalendarDate {
  const date = new Date(Date.UTC(d.year, d.month - 1, d.day + 1));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

describe('Idade (propriedades)', () => {
  it('coincide com o oráculo para qualquer nascimento e data de hoje', () => {
    fc.assert(
      fc.property(birthDateArb, calendarDateArb(1900, 2130), (birth, today) => {
        fc.pre(compareDates(birth, today) <= 0);
        return isAdult(birth, today) === oracleIsAdult(birth, today);
      }),
    );
  });

  it('monotonia: quem é adulto hoje continua adulto amanhã', () => {
    fc.assert(
      fc.property(birthDateArb, calendarDateArb(1900, 2130), (birth, today) => {
        fc.pre(isAdult(birth, today));
        return isAdult(birth, nextDay(today));
      }),
    );
  });
});
