import { zodResolver } from '@hookform/resolvers/zod';
import {
  brDateToIso,
  evaluateBirthDate,
  formatCentsBrl,
  isoDateToBr,
  isValidCpf,
  isValidFullName,
  maskBrlInput,
  maskCpfInput,
  maskDateInput,
  normalizeCpf,
  normalizeText,
  parseBrlInputToCents,
} from '@kyc/shared';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { useSignInPrefill } from '../../auth/SignInPrefill';
import type { DraftView } from '../api';
import { fieldMessage } from '../messages';
import { useOnboarding, useSubmit } from '../OnboardingProvider';
import { ErrorText, PrimaryButton, SecondaryButton, StepScreen, TextField } from '../ui';

const schema = z.object({
  fullName: z.string().refine((v) => isValidFullName(normalizeText(v)), { message: 'INVALID_NAME' }),
  cpf: z.string().refine(isValidCpf, { message: 'INVALID_CPF' }),
  birthDate: z.string().superRefine((value, ctx) => {
    const iso = brDateToIso(value);
    const result = iso ? evaluateBirthDate(iso, new Date()) : ({ ok: false, error: 'INVALID_DATE' } as const);
    if (!result.ok) ctx.addIssue({ code: 'custom', message: result.error });
    else if (!result.isAdult) ctx.addIssue({ code: 'custom', message: 'UNDERAGE' });
  }),
  email: z
    .string()
    .trim()
    .max(254, { message: 'TOO_LONG' })
    .pipe(z.email({ message: 'INVALID_EMAIL' })),
  income: z.string().refine((v) => parseBrlInputToCents(v) > 0, { message: 'INVALID_INCOME' }),
});

type Form = z.input<typeof schema>;

function toForm(draft: DraftView | null): Form {
  const p = draft?.personalData;
  return {
    fullName: p?.fullName ?? '',
    cpf: p ? maskCpfInput(p.cpf) : '',
    birthDate: p ? (isoDateToBr(p.birthDate) ?? '') : '',
    email: p?.email ?? '',
    income: p ? formatCentsBrl(p.monthlyIncomeCents) : '',
  };
}

/** Etapa 1 de 6 (CAD-01, CAD-02). */
export function PersonalDataScreen() {
  const router = useRouter();
  const prefill = useSignInPrefill();
  const { draft, ensureDraft, applyDraft, api } = useOnboarding();
  const { busy, error, submit } = useSubmit();
  const { control, handleSubmit, formState, reset, getValues } = useForm<Form>({
    resolver: zodResolver(schema),
    mode: 'onTouched',
    defaultValues: toForm(draft),
  });

  useEffect(() => {
    if (draft?.personalData && !formState.isDirty) reset(toForm(draft));
  }, [draft, formState.isDirty, reset]);

  const onSubmit = handleSubmit((form) =>
    submit(async () => {
      await ensureDraft();
      const view = await api.savePersonalData({
        fullName: normalizeText(form.fullName),
        cpf: normalizeCpf(form.cpf),
        birthDate: brDateToIso(form.birthDate) ?? '',
        email: form.email.trim().toLowerCase(),
        monthlyIncomeCents: parseBrlInputToCents(form.income),
      });
      await applyDraft(view);
      router.push('/onboarding/address');
    }),
  );

  const serverField = (name: string) => error?.fields[name];
  const fieldError = (name: keyof Form) => fieldMessage(formState.errors[name]?.message) ?? serverField(name);

  return (
    <StepScreen
      screen="personal-data"
      step={1}
      title="Seus dados"
      footer={
        <PrimaryButton
          label="Continuar"
          testID="personal-data-continue-button"
          busy={busy}
          disabled={!formState.isValid}
          onPress={() => void onSubmit()}
        />
      }
    >
      <Controller
        control={control}
        name="fullName"
        render={({ field }) => (
          <TextField
            id="personal-data-full-name"
            label="Nome completo"
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            autoCapitalize="words"
            autoComplete="name"
            textContentType="name"
            maxLength={120}
            error={fieldError('fullName')}
          />
        )}
      />
      <Controller
        control={control}
        name="cpf"
        render={({ field }) => (
          <TextField
            id="personal-data-cpf"
            label="CPF"
            value={field.value}
            onChangeText={(text) => field.onChange(maskCpfInput(text))}
            onBlur={field.onBlur}
            keyboardType="number-pad"
            placeholder="000.000.000-00"
            maxLength={14}
            error={fieldError('cpf')}
          />
        )}
      />
      <Controller
        control={control}
        name="birthDate"
        render={({ field }) => (
          <TextField
            id="personal-data-birth-date"
            label="Data de nascimento"
            value={field.value}
            onChangeText={(text) => field.onChange(maskDateInput(text))}
            onBlur={field.onBlur}
            keyboardType="number-pad"
            placeholder="DD/MM/AAAA"
            maxLength={10}
            error={fieldError('birthDate')}
          />
        )}
      />
      <Controller
        control={control}
        name="email"
        render={({ field }) => (
          <TextField
            id="personal-data-email"
            label="E-mail"
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            textContentType="emailAddress"
            maxLength={254}
            error={fieldError('email')}
          />
        )}
      />
      <Controller
        control={control}
        name="income"
        render={({ field }) => (
          <TextField
            id="personal-data-income"
            label="Renda mensal"
            value={field.value}
            onChangeText={(text) => field.onChange(maskBrlInput(text))}
            onBlur={field.onBlur}
            keyboardType="number-pad"
            placeholder="R$ 0,00"
            error={fieldError('income')}
          />
        )}
      />
      {error ? <ErrorText testID="personal-data-error" message={error.message} /> : null}
      {error?.code === 'CPF_ALREADY_REGISTERED' ? (
        <SecondaryButton
          label="Entrar"
          testID="personal-data-sign-in-button"
          onPress={() => {
            // R-APP-02: o CPF já digitado vai ao login só em memória, uma vez.
            prefill.setCpf(normalizeCpf(getValues('cpf')));
            router.replace('/sign-in');
          }}
        />
      ) : null}
    </StepScreen>
  );
}
