import { isValidCpf, maskCpfInput, normalizeCpf } from '@kyc/shared';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import { useApiClient } from '../../../shared/api/ApiProvider';
import { useSession } from '../../../shared/session/SessionProvider';
import {
  ErrorText,
  PrimaryButton,
  SecondaryButton,
  StepScreen,
  TextField,
  styles,
  useSecondsUntil,
} from '../../onboarding/ui';
import { authApi } from '../api';
import { authErrorInfo, lockedMessage, SESSION_EXPIRED_MESSAGE } from '../messages';
import { useSignInPrefill } from '../SignInPrefill';

/** Login com CPF e senha (AUT-01, AUT-05). O destino depois do login vem da rota inicial, pelo `nextStep`. */
export function SignInScreen() {
  const router = useRouter();
  const client = useApiClient();
  const session = useSession();
  const prefill = useSignInPrefill();
  const api = useRef(authApi(client)).current;
  const [cpf, setCpf] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedUntil, setLockedUntil] = useState<string | null>(null);
  const running = useRef(false);
  const lockSeconds = useSecondsUntil(lockedUntil);
  // O aviso de sessão vencida é mostrado uma vez e o motivo é apagado, para o aviso não voltar (R-APP-05).
  const [sessionExpired] = useState(session.expiredReason === 'expired');
  const { clearExpiredReason } = session;
  useEffect(() => {
    clearExpiredReason();
  }, [clearExpiredReason]);

  // R-APP-02: o CPF vindo do cadastro é usado uma vez e apagado.
  useEffect(() => {
    const carried = prefill.takeCpf();
    if (carried) setCpf(maskCpfInput(carried));
  }, [prefill]);

  const cpfInvalid = cpf.length >= 14 && !isValidCpf(cpf);
  const locked = lockedUntil !== null && lockSeconds > 0;
  const canSubmit = isValidCpf(cpf) && password.length > 0 && !locked;

  const submit = async () => {
    if (running.current || !canSubmit) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const tokens = await api.login(normalizeCpf(cpf), password);
      setPassword('');
      await session.signIn({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });
      router.replace('/');
    } catch (caught) {
      const info = authErrorInfo(caught);
      setPassword('');
      if (info.code === 'LOGIN_LOCKED' && info.retryAt) {
        setLockedUntil(info.retryAt);
        setError(null);
      } else {
        setError(info.message);
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <StepScreen screen="sign-in" title="Entrar">
      {sessionExpired ? (
        <ErrorText testID="sign-in-session-expired-text" message={SESSION_EXPIRED_MESSAGE} />
      ) : null}
      <TextField
        id="sign-in-cpf"
        label="CPF"
        value={cpf}
        onChangeText={(text) => setCpf(maskCpfInput(text))}
        keyboardType="number-pad"
        autoComplete="username"
        textContentType="username"
        maxLength={14}
        error={cpfInvalid ? 'CPF inválido.' : undefined}
      />
      <TextField
        id="sign-in-password"
        label="Senha"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="current-password"
        textContentType="password"
        maxLength={128}
      />
      {locked && lockedUntil ? (
        <ErrorText testID="sign-in-locked-text" message={lockedMessage(lockedUntil)} />
      ) : null}
      {error ? <ErrorText testID="sign-in-error" message={error} /> : null}
      <PrimaryButton
        label="Entrar"
        testID="sign-in-submit-button"
        busy={busy}
        disabled={!canSubmit}
        onPress={() => void submit()}
      />
      <Text style={styles.muted}>Ainda não tem conta?</Text>
      <SecondaryButton
        label="Abrir conta"
        testID="sign-in-open-account-button"
        onPress={() => router.replace('/onboarding/personal-data')}
      />
    </StepScreen>
  );
}
