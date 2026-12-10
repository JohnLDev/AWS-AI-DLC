import { formatPhone } from '@kyc/shared';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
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

const NEEDS_NEW_CODE = new Set(['TOO_MANY_ATTEMPTS', 'CODE_EXPIRED', 'NO_ACTIVE_CODE']);

/** Etapa 4 de 6 (CAD-04): confirma o código e permite reenviar depois de 60 s. */
export function PhoneCodeScreen() {
  const router = useRouter();
  const { draft, api, applyDraft, phoneCode, setPhoneCode } = useOnboarding();
  const verify = useSubmit();
  const resend = useSubmit();
  const [code, setCode] = useState('');
  const [resent, setResent] = useState(false);
  const phone = phoneCode?.phone ?? draft?.phone ?? null;
  const rateLimitedUntil = resend.error?.code === 'RATE_LIMITED' ? resend.error.retryAt : null;
  const wait = useSecondsUntil(rateLimitedUntil ?? phoneCode?.resendAvailableAt);
  const valid = /^\d{6}$/.test(code);

  const onVerify = () =>
    verify.submit(async () => {
      const view = await api.verifyPhoneCode(code);
      await applyDraft(view);
      router.push('/onboarding/password');
    });

  const onResend = () =>
    resend.submit(async () => {
      if (!phone) {
        router.replace('/onboarding/phone');
        return;
      }
      const sent = await api.requestPhoneCode(phone);
      setPhoneCode({ phone, resendAvailableAt: sent.resendAvailableAt });
      verify.setError(null);
      setCode('');
      setResent(true);
    });

  return (
    <StepScreen
      screen="phone-code"
      step={4}
      previous="/onboarding/phone"
      title="Digite o código"
      footer={
        <PrimaryButton
          label="Confirmar"
          testID="phone-code-continue-button"
          busy={verify.busy}
          disabled={!valid || (verify.error !== null && NEEDS_NEW_CODE.has(verify.error.code))}
          onPress={() => void onVerify()}
        />
      }
    >
      <Text style={styles.muted}>
        {phone
          ? `Enviamos um código de 6 dígitos para ${formatPhone(phone)}.`
          : 'Enviamos um código de 6 dígitos.'}
      </Text>
      <TextField
        id="phone-code-code"
        label="Código de 6 dígitos"
        value={code}
        onChangeText={(text) => setCode(text.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={6}
      />
      {verify.error ? <ErrorText testID="phone-code-error" message={verify.error.message} /> : null}
      {resend.error ? <ErrorText testID="phone-code-resend-error" message={resend.error.message} /> : null}
      {resent && !resend.error ? <Text testID="phone-code-resent-text">Enviamos um novo código.</Text> : null}
      <SecondaryButton
        label={wait > 0 ? `Reenviar código em ${formatSeconds(wait)}` : 'Reenviar código'}
        testID="phone-code-resend-button"
        disabled={wait > 0 || resend.busy}
        onPress={() => void onResend()}
      />
      <SecondaryButton
        label="Trocar número"
        testID="phone-code-change-phone-button"
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/onboarding/phone'))}
      />
    </StepScreen>
  );
}
