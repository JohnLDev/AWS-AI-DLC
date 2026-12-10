import fc from 'fast-check';
import {
  VALID_DDDS,
  brDateToIso,
  checkPasswordRules,
  formatCentsBrl,
  formatCpf,
  formatPhone,
  isoDateToBr,
  maskCpfInput,
  maskDateInput,
  maskPhoneInput,
  normalizeCpf,
  normalizePhone,
  normalizeText,
  parseBrlInputToCents,
} from '../../src';
import { calendarDateArb, validCpfArb } from './arbitraries';

/** Geradores de domínio da U2 (PBT-07). */
const dddArb = fc.constantFrom(...VALID_DDDS);
const e164Arb = fc
  .tuple(dddArb, fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 8, maxLength: 8 }))
  .map(([ddd, rest]) => `+55${ddd}9${rest.join('')}`);
const isoDateArb = calendarDateArb(1900, 2100).map(
  (d) => `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`,
);

describe('celular (propriedades)', () => {
  it('ida e volta: normalizePhone(formatPhone(p)) = p', () => {
    fc.assert(fc.property(e164Arb, (phone) => normalizePhone(formatPhone(phone)) === phone));
  });

  it('a máscara de digitação também volta ao E.164', () => {
    fc.assert(fc.property(e164Arb, (phone) => normalizePhone(maskPhoneInput(phone.slice(3))) === phone));
  });

  it('normalizar é idempotente', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 20 }), (input) => {
        const once = normalizePhone(input);
        return once === null || normalizePhone(once) === once;
      }),
    );
  });
});

describe('texto (propriedades)', () => {
  it('normalizeText é idempotente e sem espaços duplos ou nas pontas', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (input) => {
        const once = normalizeText(input);
        return normalizeText(once) === once && !/\s{2}/.test(once) && once === once.trim();
      }),
    );
  });
});

describe('máscaras (propriedades)', () => {
  it('CPF mascarado volta ao canônico', () => {
    fc.assert(
      fc.property(
        validCpfArb,
        (cpf) => normalizeCpf(maskCpfInput(cpf)) === cpf && maskCpfInput(cpf) === formatCpf(cpf),
      ),
    );
  });

  it('data: ida e volta entre ISO e DD/MM/AAAA, e a máscara de digitação produz o formato brasileiro', () => {
    fc.assert(
      fc.property(isoDateArb, (iso) => {
        const br = isoDateToBr(iso);
        return br !== null && brDateToIso(br) === iso && maskDateInput(br.replace(/\D/g, '')) === br;
      }),
    );
  });

  it('reais: ida e volta entre centavos e texto', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000_000 }),
        (cents) => parseBrlInputToCents(formatCentsBrl(cents)) === cents,
      ),
    );
  });
});

describe('senha (propriedades)', () => {
  it('toda senha que contém o CPF é recusada', () => {
    fc.assert(
      fc.property(
        validCpfArb,
        fc.string({ maxLength: 10 }),
        fc.string({ maxLength: 10 }),
        (cpf, before, after) =>
          checkPasswordRules(`${before}${cpf}${after}`, { cpf }).includes('CONTAINS_CPF'),
      ),
    );
  });

  it('toda senha que contém a data de nascimento num formato proibido é recusada', () => {
    fc.assert(
      fc.property(
        isoDateArb,
        fc.integer({ min: 0, max: 2 }),
        fc.string({ maxLength: 8 }),
        (iso, form, extra) => {
          const [y, m, d] = iso.split('-') as [string, string, string];
          const forms = [`${d}${m}${y}`, `${y}${m}${d}`, `${d}${m}${y.slice(2)}`];
          return checkPasswordRules(`${extra}${forms[form]}`, { birthDate: iso }).includes(
            'CONTAINS_BIRTH_DATE',
          );
        },
      ),
    );
  });
});
