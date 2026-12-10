import { formatPhone, maskPhoneInput, normalizePhone } from '@kyc/shared';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { fieldMessage } from '../messages';
import { useOnboarding, useSubmit } from '../OnboardingProvider';
import {
  ErrorText,
  PrimaryButton,
  SecondaryButton,
  StepScreen,
  TextField,
  formatSeconds,
  styles,
  useSecondsUntil,
} from '../ui';

/** Etapa 3 de 6 (CAD-04): pede o código de confirmação do celular. */
export function PhoneScreen() {
  const router = useRouter();
  const { draft, api, setPhoneCode } = useOnboarding();
  const { busy, error, submit } = useSubmit();
  const [value, setValue] = useState(draft?.phone ? formatPhone(draft.phone) : '');
  const [touched, setTouched] = useState(false);
  const normalized = normalizePhone(value);
  const wait = useSecondsUntil(error?.code === 'RATE_LIMITED' ? error.retryAt : null);
  const localError = touched && !normalized ? fieldMessage('INVALID_PHONE') : undefined;

  const onSubmit = () =>
    submit(async () => {
      if (!normalized) return;
      // Celular já confirmado e sem troca: segue sem mandar outro código (R-PHN-07).
      if (draft?.phoneVerified && draft.phone === normalized) {
        router.push('/onboarding/password');
        return;
      }
      const sent = await api.requestPhoneCode(normalized);
      setPhoneCode({ phone: normalized, resendAvailableAt: sent.resendAvailableAt });
      router.push('/onboarding/phone-code');
    });

  return (
    <StepScreen
      screen="phone"
      step={3}
      previous="/onboarding/address"
      title="Seu celular"
      footer={
        <PrimaryButton
          label="Enviar código"
          testID="phone-continue-button"
          busy={busy}
          disabled={!normalized || wait > 0}
          onPress={() => void onSubmit()}
        />
      }
    >
      <Text style={styles.muted}>Vamos enviar um código por SMS para confirmar o número.</Text>
      <TextField
        id="phone-number"
        label="Celular com DDD"
        value={value}
        onChangeText={(text) => setValue(maskPhoneInput(text))}
        onBlur={() => setTouched(true)}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        placeholder="(11) 91234-5678"
        maxLength={15}
        error={localError ?? error?.fields.phone}
      />
      {error ? (
        <ErrorText
          testID="phone-error"
          message={wait > 0 ? `${error.message} Aguarde ${formatSeconds(wait)}.` : error.message}
        />
      ) : null}
      {error?.code === 'RATE_LIMITED' && draft?.phone === normalized && !draft?.phoneVerified ? (
        <SecondaryButton
          label="Digitar o código recebido"
          testID="phone-enter-code-button"
          onPress={() => router.push('/onboarding/phone-code')}
        />
      ) : null}
    </StepScreen>
  );
}
