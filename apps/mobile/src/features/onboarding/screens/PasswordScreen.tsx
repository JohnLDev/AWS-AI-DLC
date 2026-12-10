import { checkPasswordRules } from '@kyc/shared';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { FIELD_MESSAGES, PASSWORD_REASON_MESSAGES } from '../messages';
import { useOnboarding, useSubmit } from '../OnboardingProvider';
import { ErrorText, PrimaryButton, SecondaryButton, StepScreen, TextField, styles } from '../ui';

/** Etapa 5 de 6 (CRED-01). A senha fica só em memória até a criação da conta (R-PWD-06). */
export function PasswordScreen() {
  const router = useRouter();
  const { draft, api, setPassword } = useOnboarding();
  const { busy, error, submit } = useSubmit();
  const [password, setValue] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [visible, setVisible] = useState(false);
  const [touched, setTouched] = useState(false);

  const violations = checkPasswordRules(password, {
    cpf: draft?.personalData?.cpf,
    birthDate: draft?.personalData?.birthDate,
  });
  const mismatch = confirmation.length > 0 && confirmation !== password;
  const canSubmit = violations.length === 0 && confirmation === password && password.length > 0;
  const reasons = error?.code === 'WEAK_PASSWORD' ? error.reasons : touched ? violations : [];

  const onSubmit = () =>
    submit(async () => {
      await api.checkPassword(password);
      setPassword(password);
      router.push('/onboarding/consents');
    });

  return (
    <StepScreen
      screen="password"
      step={5}
      previous="/onboarding/phone"
      title="Crie sua senha"
      footer={
        <PrimaryButton
          label="Continuar"
          testID="password-continue-button"
          busy={busy}
          disabled={!canSubmit}
          onPress={() => void onSubmit()}
        />
      }
    >
      <Text style={styles.muted}>
        Use pelo menos 8 caracteres. Uma frase com palavras fáceis de lembrar é uma boa opção. Não use o seu
        CPF nem a sua data de nascimento.
      </Text>
      <TextField
        id="password-password"
        label="Senha"
        value={password}
        onChangeText={(text) => {
          setValue(text);
          setPassword(null);
        }}
        onBlur={() => setTouched(true)}
        secureTextEntry={!visible}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        maxLength={128}
      />
      <TextField
        id="password-confirmation"
        label="Confirme a senha"
        value={confirmation}
        onChangeText={setConfirmation}
        secureTextEntry={!visible}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        maxLength={128}
        error={mismatch ? FIELD_MESSAGES.PASSWORD_MISMATCH : undefined}
      />
      <SecondaryButton
        label={visible ? 'Ocultar senha' : 'Mostrar senha'}
        testID="password-visibility-button"
        onPress={() => setVisible((v) => !v)}
      />
      {reasons.length > 0 ? (
        <View testID="password-reasons">
          {reasons.map((reason) => (
            <ErrorText
              key={reason}
              testID={`password-reason-${reason}`}
              message={PASSWORD_REASON_MESSAGES[reason] ?? PASSWORD_REASON_MESSAGES.PROVIDER_POLICY ?? ''}
            />
          ))}
        </View>
      ) : null}
      {error ? <ErrorText testID="password-error" message={error.message} /> : null}
    </StepScreen>
  );
}
