import { formatCpf, isValidCpf, maskCpf, normalizeCpf, validateCpf } from '../../src/cpf';
import { cpfFromBase, generateCpfEndingWith } from '../../src/testing';

describe('validateCpf', () => {
  it('aceita CPF válido sem máscara', () => {
    expect(validateCpf('52998224725')).toEqual({ ok: true, cpf: '52998224725' });
  });

  it('aceita CPF válido com máscara e devolve a forma canônica', () => {
    expect(validateCpf('529.982.247-25')).toEqual({ ok: true, cpf: '52998224725' });
  });

  it('rejeita dígito verificador errado', () => {
    expect(validateCpf('529.982.247-24')).toEqual({ ok: false, error: 'INVALID_CHECK_DIGIT' });
  });

  it('rejeita todos os dígitos iguais', () => {
    expect(validateCpf('111.111.111-11')).toEqual({ ok: false, error: 'ALL_SAME_DIGITS' });
  });

  it.each(['', '123', '5299822472', '529982247250', '52998224a25'])(
    'rejeita formato inválido: %p',
    (value) => {
      expect(validateCpf(value)).toEqual({ ok: false, error: 'INVALID_FORMAT' });
    },
  );

  // Regressão (PBT-10): contraexemplos encontrados pelo fast-check. Os dois CPFs de cada par são válidos e
  // diferem só no primeiro dígito, porque o resto 10 vira dígito verificador 0.
  it.each([
    ['22617338100', '32617338100'],
    ['67721996007', '77721996007'],
  ])('pares válidos que diferem em um dígito da base: %s e %s', (a, b) => {
    expect(validateCpf(a).ok).toBe(true);
    expect(validateCpf(b).ok).toBe(true);
  });

  it('isValidCpf espelha validateCpf', () => {
    expect(isValidCpf('52998224725')).toBe(true);
    expect(isValidCpf('52998224724')).toBe(false);
  });
});

describe('formatação e máscara', () => {
  it('formata e normaliza', () => {
    expect(formatCpf('52998224725')).toBe('529.982.247-25');
    expect(normalizeCpf(' 529.982.247-25 ')).toBe('52998224725');
  });

  it('formatCpf exige 11 dígitos', () => {
    expect(() => formatCpf('123')).toThrow();
  });

  it('mascara para log', () => {
    expect(maskCpf('529.982.247-25')).toBe('***.***.***-25');
    expect(maskCpf('lixo')).toBe('***.***.***-**');
  });
});

describe('geradores de teste', () => {
  it.each([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])('gera CPF válido terminado em %i', (digit) => {
    const cpf = generateCpfEndingWith(digit);
    expect(cpf.endsWith(String(digit))).toBe(true);
    expect(isValidCpf(cpf)).toBe(true);
  });

  it('cpfFromBase calcula os verificadores', () => {
    expect(cpfFromBase([5, 2, 9, 9, 8, 2, 2, 4, 7])).toBe('52998224725');
  });

  it('cpfFromBase e generateCpfEndingWith validam a entrada', () => {
    expect(() => cpfFromBase([1, 2, 3])).toThrow();
    expect(() => generateCpfEndingWith(10)).toThrow();
  });
});
