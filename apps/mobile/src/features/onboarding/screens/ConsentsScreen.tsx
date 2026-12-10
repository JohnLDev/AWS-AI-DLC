import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import type { ConsentDocument } from '../api';
import { toErrorInfo } from '../messages';
import { CONSENT_DOCUMENTS_QUERY_KEY, useOnboarding, useSubmit } from '../OnboardingProvider';
import { routeForStep } from '../steps';
import { ErrorText, Loading, PrimaryButton, SecondaryButton, StepScreen, colors, styles } from '../ui';

const TEST_IDS: Record<ConsentDocument['documentType'], string> = {
  TERMS_OF_USE: 'terms',
  PRIVACY_POLICY: 'privacy',
};

/** Etapa 6 de 6 (CRED-02) e criação da conta (CRED-04). */
export function ConsentsScreen() {
  const router = useRouter();
  const { draft, api, applyDraft, password, finish } = useOnboarding();
  const accept = useSubmit();
  const create = useSubmit();
  const [needsPassword, setNeedsPassword] = useState(false);
  const documents = useQuery({ queryKey: CONSENT_DOCUMENTS_QUERY_KEY, queryFn: api.getConsentDocuments });

  if (documents.isPending) return <Loading testID="consents-loading-indicator" />;
  if (documents.error) {
    return (
      <StepScreen screen="consents" step={6} title="Termos e privacidade">
        <ErrorText testID="consents-load-error" message={toErrorInfo(documents.error).message} />
        <SecondaryButton
          label="Tentar de novo"
          testID="consents-retry-button"
          onPress={() => void documents.refetch()}
        />
      </StepScreen>
    );
  }

  const docs = documents.data;
  const isAccepted = (doc: ConsentDocument) =>
    Boolean(
      draft?.consents.some((c) => c.documentType === doc.documentType && c.documentVersion === doc.version),
    );
  const allAccepted = docs.length > 0 && docs.every(isAccepted);

  const onAccept = (doc: ConsentDocument) =>
    accept.submit(async () => {
      try {
        await applyDraft(
          await api.saveConsents([{ documentType: doc.documentType, documentVersion: doc.version }]),
        );
      } catch (error) {
        // Nova versão publicada durante o cadastro (R-CON-04): mostra a versão vigente.
        if (toErrorInfo(error).code === 'DOCUMENT_VERSION_NOT_CURRENT') void documents.refetch();
        throw error;
      }
    });

  const onCreate = () =>
    create.submit(async () => {
      if (!password) {
        // App reaberto: a senha não fica guardada, então a pessoa digita de novo (CRED-04).
        setNeedsPassword(true);
        router.push('/onboarding/password');
        return;
      }
      try {
        const result = await api.createAccount(password);
        await finish(result);
        router.replace(result.nextStep === 'START_KYC' ? '/kyc/start' : '/sign-in');
      } catch (error) {
        const info = toErrorInfo(error);
        if (info.code === 'DRAFT_INCOMPLETE') router.push(routeForStep(info.missingSteps[0]));
        if (info.code === 'INVALID_CREDENTIALS') router.push('/onboarding/password');
        throw error;
      }
    });

  return (
    <StepScreen
      screen="consents"
      step={6}
      previous="/onboarding/password"
      title="Termos e privacidade"
      footer={
        <PrimaryButton
          label="Criar conta"
          testID="consents-create-account-button"
          busy={create.busy}
          disabled={!allAccepted || accept.busy}
          onPress={() => void onCreate()}
        />
      }
    >
      <Text style={styles.muted}>Leia e aceite os dois documentos para criar a conta.</Text>
      {docs.map((doc) => {
        const accepted = isAccepted(doc);
        const id = TEST_IDS[doc.documentType];
        return (
          <View key={doc.documentType} style={styles.document} testID={`consents-${id}-document`}>
            <Text accessibilityRole="header" style={styles.body}>
              {doc.title} (versão {doc.version})
            </Text>
            <Text style={styles.muted} testID={`consents-${id}-content`}>
              {doc.content}
            </Text>
            {accepted ? (
              <Text style={{ color: colors.success }} testID={`consents-${id}-accepted-text`}>
                Aceito
              </Text>
            ) : (
              <SecondaryButton
                label={`Aceitar ${doc.title.toLowerCase()}`}
                testID={`consents-${id}-accept-button`}
                disabled={accept.busy}
                onPress={() => void onAccept(doc)}
              />
            )}
          </View>
        );
      })}
      {needsPassword ? (
        <Text testID="consents-password-needed-text">Digite a senha de novo para continuar.</Text>
      ) : null}
      {accept.error ? <ErrorText testID="consents-accept-error" message={accept.error.message} /> : null}
      {create.error ? <ErrorText testID="consents-error" message={create.error.message} /> : null}
      {create.error?.code === 'CPF_ALREADY_REGISTERED' ? (
        <SecondaryButton
          label="Entrar"
          testID="consents-sign-in-button"
          onPress={() => router.replace('/sign-in')}
        />
      ) : null}
    </StepScreen>
  );
}
