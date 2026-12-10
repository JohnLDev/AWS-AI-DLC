import {
  addressSchema,
  birthDateForms,
  brDateToIso,
  checkPasswordRules,
  consentsSchema,
  formatCentsBrl,
  formatPhone,
  isValidFullName,
  isoDateToBr,
  maskBrlInput,
  maskCepInput,
  maskCpfInput,
  maskDateInput,
  maskPhoneInput,
  normalizeCep,
  normalizePhone,
  normalizeText,
  parseBrlInputToCents,
  passwordLength,
  personalDataSchema,
  phoneCodeSchema,
  phoneSchema,
} from '../../src';

describe('texto e nome (R-PER-01)', () => {
  it('normaliza espaços', () => {
    expect(normalizeText('  Ana   Maria \t Souza ')).toBe('Ana Maria Souza');
  });

  it.each([
    ['Ana Souza', true],
    ["Joana D'Arc", true],
    ['José da Silva-Neto', true],
    ['Ana', false],
    ['Ana 2 Souza', false],
    ['<script>x</script> y', false],
    ['A'.repeat(60) + ' ' + 'B'.repeat(60), false],
  ])('%p é válido? %p', (name, valid) => {
    expect(isValidFullName(name)).toBe(valid);
  });
});

describe('celular (R-PHN-01)', () => {
  it.each(['(11) 91234-5678', '11912345678', '+55 11 91234-5678', '5511912345678'])(
    'normaliza %p',
    (input) => {
      expect(normalizePhone(input)).toBe('+5511912345678');
    },
  );

  it.each(['(11) 81234-5678', '(20) 91234-5678', '1191234567', '+1 415 555 0100'])('rejeita %p', (input) => {
    expect(normalizePhone(input)).toBeNull();
  });

  it('formata E.164', () => {
    expect(formatPhone('+5511912345678')).toBe('(11) 91234-5678');
    expect(() => formatPhone('123')).toThrow();
  });
});

describe('máscaras', () => {
  it('CPF progressivo', () => {
    expect(maskCpfInput('529')).toBe('529');
    expect(maskCpfInput('5299822')).toBe('529.982.2');
    expect(maskCpfInput('52998224725999')).toBe('529.982.247-25');
  });

  it('data', () => {
    expect(maskDateInput('0912')).toBe('09/12');
    expect(maskDateInput('09122008')).toBe('09/12/2008');
    expect(brDateToIso('09/12/2008')).toBe('2008-12-09');
    expect(brDateToIso('09/12')).toBeNull();
    expect(isoDateToBr('2008-12-09')).toBe('09/12/2008');
    expect(isoDateToBr('x')).toBeNull();
  });

  it('celular e CEP', () => {
    expect(maskPhoneInput('')).toBe('');
    expect(maskPhoneInput('1')).toBe('(1');
    expect(maskPhoneInput('11912')).toBe('(11) 912');
    expect(maskPhoneInput('11912345678')).toBe('(11) 91234-5678');
    expect(maskCepInput('01310')).toBe('01310');
    expect(maskCepInput('01310100')).toBe('01310-100');
    expect(normalizeCep('01310-100')).toBe('01310100');
    expect(normalizeCep('0131')).toBeNull();
  });

  it('reais em centavos', () => {
    expect(formatCentsBrl(0)).toBe('R$ 0,00');
    expect(formatCentsBrl(123456)).toBe('R$ 1.234,56');
    expect(formatCentsBrl(1_000_000_000)).toBe('R$ 10.000.000,00');
    expect(() => formatCentsBrl(-1)).toThrow();
    expect(parseBrlInputToCents('R$ 1.234,56')).toBe(123456);
    expect(parseBrlInputToCents('')).toBe(0);
    expect(maskBrlInput('500000')).toBe('R$ 5.000,00');
  });
});

describe('senha (R-PWD-01, R-PWD-02)', () => {
  const context = { cpf: '529.982.247-25', birthDate: '1990-03-15' };

  it('aceita senha longa sem dados pessoais', () => {
    expect(checkPasswordRules('cavalo azul bateria', context)).toEqual([]);
  });

  it('conta caracteres Unicode, não unidades UTF-16', () => {
    expect(passwordLength('😀😀😀😀')).toBe(4);
    expect(checkPasswordRules('😀😀😀😀😀😀😀')).toEqual(['TOO_SHORT']);
  });

  it('rejeita curta, longa, com CPF e com data de nascimento', () => {
    expect(checkPasswordRules('abc')).toEqual(['TOO_SHORT']);
    expect(checkPasswordRules('a'.repeat(129))).toEqual(['TOO_LONG']);
    expect(checkPasswordRules('senha52998224725', context)).toEqual(['CONTAINS_CPF']);
    expect(checkPasswordRules('5-2-9-9-8-2-2-4-7-2-5', context)).toEqual(['CONTAINS_CPF']);
    expect(checkPasswordRules('minha15031990', context)).toEqual(['CONTAINS_BIRTH_DATE']);
    expect(checkPasswordRules('x19900315xyz', context)).toEqual(['CONTAINS_BIRTH_DATE']);
    expect(checkPasswordRules('abc150390abc', context)).toEqual(['CONTAINS_BIRTH_DATE']);
  });

  it('birthDateForms ignora data inválida', () => {
    expect(birthDateForms('x')).toEqual([]);
  });
});

describe('schemas', () => {
  const valid = {
    fullName: '  Ana   Souza ',
    cpf: '529.982.247-25',
    birthDate: '1990-03-15',
    email: ' Ana@Example.COM ',
    monthlyIncomeCents: 500000,
  };

  it('dados pessoais normalizados', () => {
    expect(personalDataSchema.parse(valid)).toEqual({
      fullName: 'Ana Souza',
      cpf: '52998224725',
      birthDate: '1990-03-15',
      email: 'ana@example.com',
      monthlyIncomeCents: 500000,
    });
  });

  it.each([
    ['cpf', '529.982.247-24'],
    ['fullName', 'Ana'],
    ['birthDate', '2023-02-29'],
    ['email', 'ana@'],
    ['monthlyIncomeCents', 0],
    ['monthlyIncomeCents', 1.5],
  ])('rejeita %s = %p', (field, value) => {
    const result = personalDataSchema.safeParse({ ...valid, [field]: value });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path[0]).toBe(field);
  });

  it('endereço com complemento opcional e UF da lista', () => {
    const address = {
      cep: '01310-100',
      street: ' Av.  Paulista ',
      number: '1000',
      district: 'Bela Vista',
      city: 'São Paulo',
      uf: 'SP',
    };
    expect(addressSchema.parse(address)).toEqual({
      ...address,
      cep: '01310100',
      street: 'Av. Paulista',
      complement: undefined,
    });
    expect(addressSchema.parse({ ...address, complement: '   ' }).complement).toBeUndefined();
    expect(addressSchema.safeParse({ ...address, uf: 'XX' }).success).toBe(false);
    expect(addressSchema.safeParse({ ...address, cep: '0131010' }).success).toBe(false);
    expect(addressSchema.safeParse({ ...address, street: '   ' }).success).toBe(false);
  });

  it('celular, código e aceites', () => {
    expect(phoneSchema.parse({ phone: '(11) 91234-5678' })).toEqual({ phone: '+5511912345678' });
    expect(phoneSchema.safeParse({ phone: '123' }).success).toBe(false);
    expect(phoneCodeSchema.safeParse({ code: '000000' }).success).toBe(true);
    expect(phoneCodeSchema.safeParse({ code: '12345' }).success).toBe(false);
    expect(
      consentsSchema.safeParse({ acceptances: [{ documentType: 'TERMS_OF_USE', documentVersion: '1.0.0' }] })
        .success,
    ).toBe(true);
    expect(
      consentsSchema.safeParse({
        acceptances: [
          { documentType: 'TERMS_OF_USE', documentVersion: '1.0.0' },
          { documentType: 'TERMS_OF_USE', documentVersion: '1.0.0' },
        ],
      }).success,
    ).toBe(false);
  });
});
