import { zodResolver } from '@hookform/resolvers/zod';
import { UFS, maskCepInput, normalizeCep, normalizeText } from '@kyc/shared';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Pressable, Text, View } from 'react-native';
import { z } from 'zod';
import type { DraftView } from '../api';
import { fieldMessage } from '../messages';
import { useOnboarding, useSubmit } from '../OnboardingProvider';
import { ErrorText, PrimaryButton, StepScreen, TextField, styles } from '../ui';

const text = (max: number) =>
  z
    .string()
    .transform(normalizeText)
    .pipe(z.string().min(1, { message: 'REQUIRED' }).max(max, { message: 'TOO_LONG' }));

const schema = z.object({
  cep: z.string().refine((v) => normalizeCep(v) !== null, { message: 'INVALID_CEP' }),
  street: text(120),
  number: text(10),
  complement: z
    .string()
    .transform(normalizeText)
    .pipe(z.string().max(60, { message: 'TOO_LONG' })),
  district: text(60),
  city: text(60),
  uf: z.enum(UFS, { message: 'INVALID_UF' }),
});

type FormInput = z.input<typeof schema>;
type FormOutput = z.output<typeof schema>;

function toForm(draft: DraftView | null): FormInput {
  const a = draft?.address;
  return {
    cep: a ? maskCepInput(a.cep) : '',
    street: a?.street ?? '',
    number: a?.number ?? '',
    complement: a?.complement ?? '',
    district: a?.district ?? '',
    city: a?.city ?? '',
    uf: (a?.uf ?? '') as FormInput['uf'],
  };
}

const TEXT_FIELDS = [
  { name: 'street', label: 'Logradouro', max: 120, autoComplete: 'address-line1' },
  { name: 'number', label: 'Número', max: 10, autoComplete: 'off' },
  { name: 'complement', label: 'Complemento (opcional)', max: 60, autoComplete: 'address-line2' },
  { name: 'district', label: 'Bairro', max: 60, autoComplete: 'off' },
  { name: 'city', label: 'Cidade', max: 60, autoComplete: 'off' },
] as const;

/** Etapa 2 de 6 (CAD-03). */
export function AddressScreen() {
  const router = useRouter();
  const { draft, applyDraft, api } = useOnboarding();
  const { busy, error, submit } = useSubmit();
  const { control, handleSubmit, formState, reset } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(schema),
    mode: 'onTouched',
    defaultValues: toForm(draft),
  });

  useEffect(() => {
    if (draft?.address && !formState.isDirty) reset(toForm(draft));
  }, [draft, formState.isDirty, reset]);

  const onSubmit = handleSubmit((form) =>
    submit(async () => {
      const view = await api.saveAddress({
        cep: normalizeCep(form.cep) ?? '',
        street: form.street,
        number: form.number,
        complement: form.complement || undefined,
        district: form.district,
        city: form.city,
        uf: form.uf,
      });
      await applyDraft(view);
      router.push('/onboarding/phone');
    }),
  );

  const fieldError = (name: keyof FormInput) =>
    fieldMessage(formState.errors[name]?.message) ?? error?.fields[name];

  return (
    <StepScreen
      screen="address"
      step={2}
      previous="/onboarding/personal-data"
      title="Seu endereço"
      footer={
        <PrimaryButton
          label="Continuar"
          testID="address-continue-button"
          busy={busy}
          disabled={!formState.isValid}
          onPress={() => void onSubmit()}
        />
      }
    >
      <Controller
        control={control}
        name="cep"
        render={({ field }) => (
          <TextField
            id="address-cep"
            label="CEP"
            value={field.value}
            onChangeText={(value) => field.onChange(maskCepInput(value))}
            onBlur={field.onBlur}
            keyboardType="number-pad"
            autoComplete="postal-code"
            textContentType="postalCode"
            placeholder="00000-000"
            maxLength={9}
            error={fieldError('cep')}
          />
        )}
      />
      {TEXT_FIELDS.map((item) => (
        <Controller
          key={item.name}
          control={control}
          name={item.name}
          render={({ field }) => (
            <TextField
              id={`address-${item.name}`}
              label={item.label}
              value={field.value}
              onChangeText={field.onChange}
              onBlur={field.onBlur}
              autoComplete={item.autoComplete}
              maxLength={item.max}
              error={fieldError(item.name)}
            />
          )}
        />
      ))}
      <Controller
        control={control}
        name="uf"
        render={({ field }) => (
          <View style={styles.field}>
            <Text style={styles.label} nativeID="address-uf-label">
              Estado (UF)
            </Text>
            <View
              style={styles.chips}
              accessibilityRole="radiogroup"
              accessibilityLabel="Estado (UF)"
              testID="address-uf-list"
            >
              {UFS.map((uf) => {
                const selected = field.value === uf;
                return (
                  <Pressable
                    key={uf}
                    accessibilityRole="radio"
                    accessibilityLabel={uf}
                    accessibilityState={{ selected, checked: selected }}
                    testID={`address-uf-${uf}-option`}
                    onPress={() => {
                      field.onChange(uf);
                      field.onBlur();
                    }}
                    style={[styles.chip, selected && styles.chipSelected]}
                  >
                    <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{uf}</Text>
                  </Pressable>
                );
              })}
            </View>
            {fieldError('uf') ? (
              <ErrorText testID="address-uf-error" message={fieldError('uf') ?? ''} />
            ) : null}
          </View>
        )}
      />
      {error ? <ErrorText testID="address-error" message={error.message} /> : null}
    </StepScreen>
  );
}
