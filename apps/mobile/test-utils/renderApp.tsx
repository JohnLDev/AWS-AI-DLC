import { Stack } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import Home from '../app/home';
import Index from '../app/index';
import KycDeclined from '../app/kyc/declined';
import KycInReview from '../app/kyc/in-review';
import KycLayout from '../app/kyc/_layout';
import KycStart from '../app/kyc/start';
import KycWaiting from '../app/kyc/waiting';
import OnboardingLayout from '../app/onboarding/_layout';
import Address from '../app/onboarding/address';
import Consents from '../app/onboarding/consents';
import Password from '../app/onboarding/password';
import PersonalData from '../app/onboarding/personal-data';
import Phone from '../app/onboarding/phone';
import PhoneCode from '../app/onboarding/phone-code';
import Resume from '../app/onboarding/resume';
import SignIn from '../app/sign-in';
import { AppProviders } from '../src/AppProviders';
import { fakeKycAdapters, type FakeKycAdapters } from './fakeKycAdapters';
import { fakeOnboardingApi, type FakeOnboardingApi } from './fakeOnboardingApi';
import { memoryStore } from './memoryStore';

/** Renderiza as rotas reais do app com o armazenamento em memória e o backend simulado. */
export async function renderApp(
  options: {
    initialUrl?: string;
    store?: ReturnType<typeof memoryStore>;
    api?: FakeOnboardingApi;
    kyc?: FakeKycAdapters;
  } = {},
) {
  const store = options.store ?? memoryStore();
  const api = options.api ?? fakeOnboardingApi();
  const kyc = options.kyc ?? fakeKycAdapters();
  function RootLayout() {
    return (
      <AppProviders store={store} baseUrl="http://api.test" fetchImpl={api.fetch} kycAdapters={kyc.adapters}>
        <Stack screenOptions={{ headerShown: false }} />
      </AppProviders>
    );
  }
  const result = await renderRouter(
    {
      _layout: RootLayout,
      index: Index,
      'sign-in': SignIn,
      home: Home,
      'kyc/_layout': KycLayout,
      'kyc/start': KycStart,
      'kyc/waiting': KycWaiting,
      'kyc/in-review': KycInReview,
      'kyc/declined': KycDeclined,
      'onboarding/_layout': OnboardingLayout,
      'onboarding/resume': Resume,
      'onboarding/personal-data': PersonalData,
      'onboarding/address': Address,
      'onboarding/phone': Phone,
      'onboarding/phone-code': PhoneCode,
      'onboarding/password': Password,
      'onboarding/consents': Consents,
    },
    { initialUrl: options.initialUrl ?? '/' },
  );
  return { ...result, store, api, kyc };
}
