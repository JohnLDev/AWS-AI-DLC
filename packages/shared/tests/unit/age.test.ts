import { anniversary, evaluateBirthDate, parseIsoDate, todayInBrazil } from '../../src/age';

// 2026-12-09 12:00 UTC = 09:00 em São Paulo
const NOW = new Date('2026-12-09T12:00:00Z');

describe('evaluateBirthDate', () => {
  it('completa 18 anos hoje: adulto', () => {
    expect(evaluateBirthDate('2008-12-09', NOW)).toMatchObject({ ok: true, isAdult: true });
  });

  it('completa 18 anos amanhã: menor', () => {
    expect(evaluateBirthDate('2008-12-10', NOW)).toMatchObject({ ok: true, isAdult: false });
  });

  it('rejeita data no futuro', () => {
    expect(evaluateBirthDate('2026-12-10', NOW)).toEqual({ ok: false, error: 'FUTURE_DATE' });
  });

  it.each(['2026-02-30', '2001-13-01', '01/01/2000', '2000-1-1'])('rejeita data inválida: %p', (value) => {
    expect(evaluateBirthDate(value, NOW)).toEqual({ ok: false, error: 'INVALID_DATE' });
  });
});

describe('fuso America/Sao_Paulo', () => {
  it('às 01:00 UTC de 10/12 ainda é 09/12 em São Paulo', () => {
    expect(todayInBrazil(new Date('2026-12-10T01:00:00Z'))).toEqual({ year: 2026, month: 12, day: 9 });
  });

  it('a pessoa que completa 18 anos em 10/12 ainda é menor às 01:00 UTC de 10/12', () => {
    expect(evaluateBirthDate('2008-12-10', new Date('2026-12-10T01:00:00Z'))).toMatchObject({
      isAdult: false,
    });
  });
});

describe('29 de fevereiro (R8.4)', () => {
  it('em ano não bissexto, completa anos em 01/03', () => {
    expect(anniversary({ year: 2008, month: 2, day: 29 }, 18)).toEqual({ year: 2026, month: 3, day: 1 });
    expect(evaluateBirthDate('2008-02-29', new Date('2026-02-28T15:00:00Z'))).toMatchObject({
      isAdult: false,
    });
    expect(evaluateBirthDate('2008-02-29', new Date('2026-03-01T15:00:00Z'))).toMatchObject({
      isAdult: true,
    });
  });

  it('em ano bissexto, completa anos em 29/02', () => {
    expect(anniversary({ year: 2006, month: 2, day: 28 }, 18)).toEqual({ year: 2024, month: 2, day: 28 });
    expect(anniversary({ year: 2004, month: 2, day: 29 }, 20)).toEqual({ year: 2024, month: 2, day: 29 });
  });

  it('parseIsoDate aceita 29/02 só em ano bissexto', () => {
    expect(parseIsoDate('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 });
    expect(parseIsoDate('2023-02-29')).toBeNull();
  });
});
