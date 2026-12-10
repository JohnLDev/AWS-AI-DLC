import { z } from 'zod';
import { isValidCpf, normalizeCpf } from '../cpf';
import { parseIsoDate } from '../age';
import { normalizePhone } from '../phone';
import { isValidFullName, normalizeText } from '../text';
import { PASSWORD_MAX_LENGTH } from '../password';

/** Schemas da U2 (U2-NFR-SEG-10), usados pelo app e pelo backend. */

export const UFS = [
  'AC',
  'AL',
  'AP',
  'AM',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MT',
  'MS',
  'MG',
  'PA',
  'PB',
  'PR',
  'PE',
  'PI',
  'RJ',
  'RN',
  'RS',
  'RO',
  'RR',
  'SC',
  'SP',
  'SE',
  'TO',
] as const;

const boundedText = (max: number) =>
  z
    .string()
    .max(max * 2)
    .transform(normalizeText)
    .pipe(z.string().min(1).max(max));

export const personalDataSchema = z.object({
  fullName: z.string().max(240).transform(normalizeText).refine(isValidFullName, { message: 'INVALID_NAME' }),
  cpf: z.string().max(20).refine(isValidCpf, { message: 'INVALID_CPF' }).transform(normalizeCpf),
  birthDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((value) => parseIsoDate(value) !== null, { message: 'INVALID_DATE' }),
  email: z
    .string()
    .trim()
    .max(254)
    .pipe(z.email())
    .transform((value) => value.toLowerCase()),
  monthlyIncomeCents: z.number().int().min(1).max(1_000_000_000),
});

export const addressSchema = z.object({
  cep: z
    .string()
    .max(10)
    .transform((value) => value.replace(/\D/g, ''))
    .pipe(z.string().regex(/^\d{8}$/, { message: 'INVALID_CEP' })),
  street: boundedText(120),
  number: boundedText(10),
  complement: z
    .string()
    .max(120)
    .transform(normalizeText)
    .pipe(z.string().max(60))
    .optional()
    .transform((value) => (value ? value : undefined)),
  district: boundedText(60),
  city: boundedText(60),
  uf: z.enum(UFS),
});

export const phoneSchema = z.object({
  phone: z
    .string()
    .max(20)
    .transform((value, ctx) => {
      const normalized = normalizePhone(value);
      if (!normalized) {
        ctx.addIssue({ code: 'custom', message: 'INVALID_PHONE' });
        return z.NEVER;
      }
      return normalized;
    }),
});

export const phoneCodeSchema = z.object({ code: z.string().regex(/^\d{6}$/, { message: 'INVALID_CODE' }) });

export const DOCUMENT_TYPES = ['TERMS_OF_USE', 'PRIVACY_POLICY'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const consentsSchema = z.object({
  acceptances: z
    .array(
      z.object({
        documentType: z.enum(DOCUMENT_TYPES),
        documentVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
      }),
    )
    .min(1)
    .max(2)
    .refine((items) => new Set(items.map((item) => item.documentType)).size === items.length, {
      message: 'DUPLICATE_DOCUMENT',
    }),
});

/** A regra de tamanho mínimo e as demais ficam em `checkPasswordRules`, para devolver todos os motivos. */
export const passwordSchema = z.object({
  password: z
    .string()
    .min(1)
    .max(PASSWORD_MAX_LENGTH * 4),
});

export type PersonalDataInput = z.input<typeof personalDataSchema>;
export type PersonalData = z.output<typeof personalDataSchema>;
export type AddressInput = z.input<typeof addressSchema>;
export type Address = z.output<typeof addressSchema>;
