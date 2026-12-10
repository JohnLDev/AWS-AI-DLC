import fc from 'fast-check';
import { formatCpf, maskCpf, normalizeCpf, validateCpf } from '../../src/cpf';
import { validCpfArb } from './arbitraries';

describe('CPF (propriedades)', () => {
  it('aceita todo CPF gerado com dígitos verificadores corretos', () => {
    fc.assert(fc.property(validCpfArb, (cpf) => validateCpf(cpf).ok));
  });

  // O dígito verificador do CPF não detecta toda troca de um dígito na base, porque o resto 10 vira 0
  // (ex.: 22617338100 e 32617338100 são ambos válidos). O que o algoritmo garante é que alterar
  // qualquer um dos dois dígitos verificadores invalida o CPF.
  it('rejeita qualquer alteração de um dígito verificador', () => {
    fc.assert(
      fc.property(validCpfArb, fc.constantFrom(9, 10), fc.integer({ min: 1, max: 9 }), (cpf, pos, delta) => {
        const digits = cpf.split('').map(Number);
        digits[pos] = ((digits[pos] ?? 0) + delta) % 10;
        return !validateCpf(digits.join('')).ok;
      }),
    );
  });

  it('alterar um dígito da base sem recalcular os verificadores invalida o CPF ou gera outro CPF', () => {
    fc.assert(
      fc.property(
        validCpfArb,
        fc.integer({ min: 0, max: 8 }),
        fc.integer({ min: 1, max: 9 }),
        (cpf, pos, delta) => {
          const digits = cpf.split('').map(Number);
          digits[pos] = ((digits[pos] ?? 0) + delta) % 10;
          const changed = digits.join('');
          const result = validateCpf(changed);
          return changed !== cpf && (!result.ok || result.cpf === changed);
        },
      ),
    );
  });

  it('ida e volta: normalize(format(cpf)) = cpf', () => {
    fc.assert(fc.property(validCpfArb, (cpf) => normalizeCpf(formatCpf(cpf)) === cpf));
  });

  it('normalize é idempotente', () => {
    fc.assert(fc.property(fc.string(), (s) => normalizeCpf(normalizeCpf(s)) === normalizeCpf(s)));
  });

  it('a máscara de log nunca revela mais que os 2 últimos dígitos', () => {
    fc.assert(
      fc.property(validCpfArb, (cpf) => {
        const masked = maskCpf(cpf);
        return masked === `***.***.***-${cpf.slice(9)}` && (masked.match(/\d/g) ?? []).length === 2;
      }),
    );
  });
});
