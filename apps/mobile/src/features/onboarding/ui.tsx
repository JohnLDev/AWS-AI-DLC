import { useRouter } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TOTAL_STEPS, type OnboardingRoute } from './steps';

/** Componentes comuns das telas do cadastro. Os `testID` seguem `{tela}-{elemento}-{papel}`. */

export const colors = {
  primary: '#0B57D0',
  text: '#111111',
  muted: '#444444',
  error: '#B3261E',
  border: '#767676',
  success: '#146C2E',
};

export function StepScreen({
  screen,
  step,
  title,
  children,
  footer,
  showBack = true,
  previous,
  headerAction,
  titleTestID,
}: {
  screen: string;
  step?: number;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  showBack?: boolean;
  /** Tela anterior, usada quando não há histórico (cadastro retomado direto numa etapa). */
  previous?: OnboardingRoute;
  /** Ação do canto superior (por exemplo, o botão "Sair", U4). */
  headerAction?: ReactNode;
  titleTestID?: string;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const canGoBack = router.canGoBack();
  const goBack = () => (canGoBack || !previous ? router.back() : router.replace(previous));
  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        contentContainerStyle={[
          styles.container,
          { paddingTop: 24 + insets.top, paddingBottom: 24 + insets.bottom },
        ]}
        keyboardShouldPersistTaps="handled"
        testID={`${screen}-screen`}
      >
        {headerAction ? <View style={styles.headerAction}>{headerAction}</View> : null}
        {showBack && (canGoBack || previous) ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Voltar"
            testID={`${screen}-back-button`}
            onPress={goBack}
            style={styles.back}
          >
            <Text style={styles.link}>Voltar</Text>
          </Pressable>
        ) : null}
        {step ? <Progress screen={screen} step={step} /> : null}
        <Text accessibilityRole="header" style={styles.title} testID={titleTestID}>
          {title}
        </Text>
        {children}
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Progress({ screen, step }: { screen: string; step: number }) {
  const label = `Etapa ${step} de ${TOTAL_STEPS}`;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 1, max: TOTAL_STEPS, now: step }}
      testID={`${screen}-progress`}
      style={styles.progress}
    >
      <Text style={styles.muted}>{label}</Text>
      <View style={styles.track}>
        <View style={[styles.bar, { width: `${(step / TOTAL_STEPS) * 100}%` }]} />
      </View>
    </View>
  );
}

type FieldProps = TextInputProps & {
  /** Prefixo do testID, por exemplo `personal-data-cpf`. */
  id: string;
  label: string;
  error?: string;
};

export function TextField({ id, label, error, ...input }: FieldProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.label} nativeID={`${id}-label`}>
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        accessibilityLabelledBy={`${id}-label`}
        accessibilityHint={error}
        aria-invalid={Boolean(error)}
        testID={`${id}-input`}
        placeholderTextColor="#6B6B6B"
        style={[styles.input, error ? styles.inputError : null]}
        {...input}
      />
      {error ? <ErrorText testID={`${id}-error`} message={error} /> : null}
    </View>
  );
}

export function ErrorText({ message, testID }: { message: string; testID: string }) {
  return (
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" testID={testID} style={styles.error}>
      {message}
    </Text>
  );
}

export function PrimaryButton({
  label,
  onPress,
  disabled,
  busy,
  testID,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  testID: string;
}) {
  const inactive = Boolean(disabled || busy);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy: Boolean(busy) }}
      disabled={inactive}
      onPress={onPress}
      testID={testID}
      style={[styles.button, inactive && styles.disabled]}
    >
      {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.buttonText}>{label}</Text>}
    </Pressable>
  );
}

export function SecondaryButton({
  label,
  onPress,
  disabled,
  testID,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={[styles.secondary, disabled && styles.disabled]}
    >
      <Text style={styles.secondaryText}>{label}</Text>
    </Pressable>
  );
}

export function Loading({ testID }: { testID: string }) {
  return (
    <View style={[styles.flex, styles.center]}>
      <ActivityIndicator accessibilityLabel="Carregando" testID={testID} />
    </View>
  );
}

/** Segundos que faltam até `until` (ISO), atualizados a cada segundo. */
export function useSecondsUntil(until: string | undefined | null): number {
  const [seconds, setSeconds] = useState(() => secondsUntil(until));
  useEffect(() => {
    setSeconds(secondsUntil(until));
    if (!until) return undefined;
    const timer = setInterval(() => {
      const left = secondsUntil(until);
      setSeconds(left);
      if (left === 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);
  return seconds;
}

function secondsUntil(until: string | undefined | null): number {
  return until ? Math.max(0, Math.ceil((new Date(until).getTime() - Date.now()) / 1000)) : 0;
}

export function formatSeconds(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: '#FFFFFF' },
  center: { alignItems: 'center', justifyContent: 'center' },
  container: { padding: 24, gap: 12, flexGrow: 1 },
  back: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  headerAction: { alignSelf: 'flex-end' },
  link: { color: colors.primary, fontSize: 16 },
  title: { fontSize: 22, fontWeight: '600', color: colors.text, marginBottom: 8 },
  muted: { color: colors.muted, fontSize: 14 },
  body: { color: colors.text, fontSize: 16 },
  progress: { gap: 6 },
  track: { height: 6, backgroundColor: '#E0E0E0', borderRadius: 3 },
  bar: { height: 6, backgroundColor: colors.primary, borderRadius: 3 },
  field: { gap: 4 },
  label: { fontSize: 14, color: colors.text, fontWeight: '500' },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    minHeight: 44,
    color: colors.text,
  },
  inputError: { borderColor: colors.error },
  error: { color: colors.error, fontSize: 14 },
  footer: { marginTop: 'auto', gap: 12, paddingTop: 16 },
  button: {
    backgroundColor: colors.primary,
    padding: 14,
    borderRadius: 8,
    alignItems: 'center',
    minHeight: 44,
  },
  buttonText: { color: '#FFFFFF', fontSize: 16 },
  secondary: {
    padding: 14,
    borderRadius: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.primary,
    minHeight: 44,
  },
  secondaryText: { color: colors.primary, fontSize: 16 },
  disabled: { opacity: 0.5 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minWidth: 48,
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { color: colors.text, fontSize: 15 },
  chipTextSelected: { color: '#FFFFFF' },
  document: { borderWidth: 1, borderColor: '#D0D0D0', borderRadius: 8, padding: 12, gap: 8 },
});
