import { act, fireEvent, screen, waitFor } from 'expo-router/testing-library';
import { SessionProvider, useSession } from '../src/shared/session/SessionProvider';
import { lockedMessage } from '../src/features/auth/messages';
import { SignInPrefillProvider, useSignInPrefill } from '../src/features/auth/SignInPrefill';
import { fakeOnboardingApi } from '../test-utils/fakeOnboardingApi';
import { memoryStore } from '../test-utils/memoryStore';
import { renderApp } from '../test-utils/renderApp';
import { render } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';

const CPF = '52998224725';
const PASSWORD = 'cavalo azul bateria grampo';
const byId = (id: string) => screen.getByTestId(id);
const press = async (id: string) => fireEvent.press(byId(id));
const shows = (id: string) => waitFor(() => expect(byId(id)).toBeTruthy());
const type = async (id: string, text: string) => fireEvent.changeText(byId(id), text);

async function openSignIn(options: { setup?: (api: ReturnType<typeof fakeOnboardingApi>) => void } = {}) {
  const api = fakeOnboardingApi();
  api.auth.credentials.set(CPF, PASSWORD);
  options.setup?.(api);
  const app = await renderApp({ api });
  await shows('welcome-screen');
  await press('welcome-sign-in-button');
  await shows('sign-in-screen');
  return { ...app, api };
}

async function submit(cpf = CPF, password = PASSWORD) {
  await type('sign-in-cpf-input', cpf);
  await type('sign-in-password-input', password);
  await waitFor(() => expect(byId('sign-in-submit-button')).toBeEnabled());
  await press('sign-in-submit-button');
}

describe('mensagem do bloqueio (R-APP-03)', () => {
  const now = new Date(2026, 11, 10, 12, 0, 0);

  it('mostra só a hora quando é hoje e a data com a hora quando é outro dia', () => {
    expect(lockedMessage(new Date(2026, 11, 10, 12, 15).toISOString(), now)).toBe(
      'Muitas tentativas. Tente de novo a partir de 12:15.',
    );
    expect(lockedMessage(new Date(2026, 11, 11, 9, 5).toISOString(), now)).toBe(
      'Muitas tentativas. Tente de novo a partir de 11/12 às 09:05.',
    );
  });

  it('não cita CPF, conta nem número de tentativas', () => {
    expect(lockedMessage(new Date(2026, 11, 10, 12, 15).toISOString(), now)).not.toMatch(
      /cpf|conta|restam|tentativas restantes/i,
    );
  });
});

describe('tela de login (AUT-01)', () => {
  it.each([
    ['HOME', 'home-screen'],
    ['IN_REVIEW', 'kyc-in-review-screen'],
    ['DECLINED_FINAL', 'kyc-declined-screen'],
    ['START_KYC', 'kyc-start-screen'],
    ['WAIT_RESULT', 'kyc-waiting-screen'],
  ] as const)('login com conta em %s leva a %s e guarda a sessão', async (nextStep, destination) => {
    const { api, store } = await openSignIn({ setup: (fake) => fake.setAccount({ nextStep }) });
    await submit();
    await shows(destination);
    expect(store.session).toEqual({ accessToken: 'access-login', refreshToken: 'refresh-login' });
    expect(api.auth.logins).toEqual([{ cpf: CPF, password: PASSWORD }]);
  });

  it('a tela inicial mostra o primeiro nome', async () => {
    await openSignIn({ setup: (fake) => fake.setAccount({ nextStep: 'HOME' }) });
    await submit();
    await shows('home-screen');
    expect(byId('home-first-name-text')).toHaveTextContent('Bem-vinda, Ana');
  });

  it('o CPF vai mascarado, o botão só habilita com CPF válido e senha, e não há "esqueci a senha"', async () => {
    await openSignIn();
    expect(byId('sign-in-submit-button')).toBeDisabled();
    await type('sign-in-cpf-input', '11111111111');
    await type('sign-in-password-input', 'x');
    await waitFor(() => expect(byId('sign-in-cpf-error')).toHaveTextContent('CPF inválido.'));
    expect(byId('sign-in-submit-button')).toBeDisabled();
    await type('sign-in-cpf-input', CPF);
    expect(byId('sign-in-cpf-input').props.value).toBe('529.982.247-25');
    await waitFor(() => expect(byId('sign-in-submit-button')).toBeEnabled());
    await type('sign-in-password-input', '');
    await waitFor(() => expect(byId('sign-in-submit-button')).toBeDisabled());
    expect(screen.queryByText(/esqueci|esqueceu/i)).toBeNull();
  });

  it('credencial errada: mensagem única que não diz qual dos dois está errado, e a senha é limpa', async () => {
    const { api } = await openSignIn();
    await submit(CPF, 'senha errada de teste');
    await shows('sign-in-error');
    expect(byId('sign-in-error')).toHaveTextContent('CPF ou senha inválidos.');
    expect(byId('sign-in-password-input').props.value).toBe('');
    expect(screen.queryByText(/existe|cadastrad/i)).toBeNull();
    // CPF sem conta recebe a mesma mensagem.
    await submit('390.533.447-05', PASSWORD);
    await waitFor(() => expect(api.auth.logins).toHaveLength(2));
    await shows('sign-in-error');
    expect(byId('sign-in-error')).toHaveTextContent('CPF ou senha inválidos.');
  });

  it('bloqueio: mostra o horário, desabilita o botão e não repete a mensagem de erro', async () => {
    const { api } = await openSignIn();
    const retryAt = new Date(Date.now() + 15 * 60_000).toISOString();
    api.respondOnce('POST', '/v1/auth/sessions', 429, 'LOGIN_LOCKED', { retryAt });
    await submit();
    await shows('sign-in-locked-text');
    expect(byId('sign-in-locked-text')).toHaveTextContent(/Tente de novo a partir de/);
    expect(screen.queryByTestId('sign-in-error')).toBeNull();
    await type('sign-in-password-input', PASSWORD);
    expect(byId('sign-in-submit-button')).toBeDisabled();
  });

  it.each([
    ['RATE_LIMITED', 429, /Muitas tentativas\. Tente novamente em instantes\./],
    ['PROVIDER_UNAVAILABLE', 503, /Serviço temporariamente indisponível/],
  ])('%s mostra a mensagem própria e libera o botão', async (code, status, message) => {
    const { api } = await openSignIn();
    api.respondOnce('POST', '/v1/auth/sessions', status, code);
    await submit();
    await shows('sign-in-error');
    expect(byId('sign-in-error')).toHaveTextContent(message);
    await type('sign-in-password-input', PASSWORD);
    await waitFor(() => expect(byId('sign-in-submit-button')).toBeEnabled());
  });

  it('falta de rede mostra a mensagem de conexão', async () => {
    const { api } = await openSignIn();
    api.failOnce('POST', '/v1/auth/sessions');
    await submit();
    await shows('sign-in-error');
    expect(byId('sign-in-error')).toHaveTextContent('Sem conexão. Verifique sua internet.');
  });

  it('dois toques seguidos enviam um só login', async () => {
    const { api } = await openSignIn();
    await type('sign-in-cpf-input', CPF);
    await type('sign-in-password-input', PASSWORD);
    await waitFor(() => expect(byId('sign-in-submit-button')).toBeEnabled());
    const button = byId('sign-in-submit-button');
    await fireEvent.press(button);
    await fireEvent.press(button);
    await shows('kyc-start-screen');
    expect(api.auth.logins).toHaveLength(1);
  });

  it('o link "Abrir conta" leva ao cadastro', async () => {
    await openSignIn();
    await press('sign-in-open-account-button');
    await shows('personal-data-screen');
  });

  it('CPF já cadastrado: o botão Entrar leva ao login com o CPF já preenchido, só uma vez', async () => {
    const api = fakeOnboardingApi();
    api.registeredCpfs.add(CPF);
    await renderApp({ api, initialUrl: '/onboarding/personal-data' });
    await shows('personal-data-screen');
    await type('personal-data-full-name-input', 'Ana Souza');
    await type('personal-data-cpf-input', CPF);
    await type('personal-data-birth-date-input', '15031990');
    await type('personal-data-email-input', 'ana@example.com');
    await type('personal-data-income-input', '500000');
    await waitFor(() => expect(byId('personal-data-continue-button')).toBeEnabled());
    await press('personal-data-continue-button');
    await shows('personal-data-sign-in-button');
    await press('personal-data-sign-in-button');
    await shows('sign-in-screen');
    expect(byId('sign-in-cpf-input').props.value).toBe('529.982.247-25');
    expect(byId('sign-in-password-input').props.value).toBe('');
  });
});

describe('sessão vencida (R-APP-05)', () => {
  it('quando a renovação é recusada, volta ao login com o aviso', async () => {
    const api = fakeOnboardingApi();
    api.respondOnce('GET', '/v1/accounts/me', 401, 'UNAUTHORIZED');
    const store = memoryStore({ session: { accessToken: 'velho', refreshToken: 'velho' } });
    await renderApp({ api, store });
    await shows('sign-in-screen');
    expect(byId('sign-in-session-expired-text')).toHaveTextContent('Sua sessão expirou. Entre novamente.');
    expect(store.session).toBeNull();
  });

  it('entrar de novo apaga o aviso', async () => {
    const api = fakeOnboardingApi();
    api.auth.credentials.set(CPF, PASSWORD);
    api.respondOnce('GET', '/v1/accounts/me', 401, 'UNAUTHORIZED');
    await renderApp({
      api,
      store: memoryStore({ session: { accessToken: 'velho', refreshToken: 'velho' } }),
    });
    await shows('sign-in-session-expired-text');
    await submit();
    await shows('kyc-start-screen');
  });
});

describe('saída (AUT-03)', () => {
  async function signedIn(
    nextStep: 'HOME' | 'START_KYC' | 'WAIT_RESULT' | 'IN_REVIEW' | 'DECLINED_FINAL',
    screenId: string,
  ) {
    const api = fakeOnboardingApi();
    api.setAccount({ nextStep });
    const store = memoryStore({ session: { accessToken: 'acc', refreshToken: 'ref-1' } });
    await renderApp({ api, store });
    await shows(screenId);
    return { api, store };
  }

  it.each([
    ['START_KYC', 'kyc-start'],
    ['WAIT_RESULT', 'kyc-waiting'],
    ['IN_REVIEW', 'kyc-in-review'],
    ['DECLINED_FINAL', 'kyc-declined'],
    ['HOME', 'home'],
  ] as const)('o botão Sair aparece na tela %s', async (nextStep, screenName) => {
    await signedIn(nextStep, `${screenName}-screen`);
    expect(byId(`${screenName}-sign-out-button`)).toBeEnabled();
  });

  it('tira o push, revoga o refresh token, apaga a sessão e vai ao login', async () => {
    const { api, store } = await signedIn('HOME', 'home-screen');
    await press('home-sign-out-button');
    await shows('sign-in-screen');
    expect(api.auth.pushTokenRemovals).toBe(1);
    expect(api.auth.logouts).toEqual(['ref-1']);
    expect(store.session).toBeNull();
    expect(screen.queryByTestId('sign-in-session-expired-text')).toBeNull();
  });

  it('sai mesmo sem rede, sem mostrar erro', async () => {
    const { api, store } = await signedIn('IN_REVIEW', 'kyc-in-review-screen');
    api.failOnce('DELETE', '/v1/push-tokens/current');
    api.failOnce('DELETE', '/v1/auth/sessions/current');
    await press('kyc-in-review-sign-out-button');
    await shows('sign-in-screen');
    expect(store.session).toBeNull();
    expect(api.auth.logouts).toEqual([]);
    expect(screen.queryByTestId('sign-in-error')).toBeNull();
  });

  it('depois de sair, entrar com outra conta não mostra o cache da anterior', async () => {
    const { api } = await signedIn('HOME', 'home-screen');
    api.auth.credentials.set(CPF, PASSWORD);
    await press('home-sign-out-button');
    await shows('sign-in-screen');
    api.setAccount({ nextStep: 'DECLINED_FINAL' });
    await submit();
    await shows('kyc-declined-screen');
  });
});

describe('tela inicial (AUT-06)', () => {
  it('sem primeiro nome, mostra só "Bem-vinda"', async () => {
    const api = fakeOnboardingApi();
    api.setAccount({ nextStep: 'HOME' });
    api.auth.firstName = null;
    await renderApp({ api, store: memoryStore({ session: { accessToken: 'a', refreshToken: 'r' } }) });
    await shows('home-screen');
    expect(byId('home-first-name-text')).toHaveTextContent('Bem-vinda');
    expect(screen.queryByText(/Bem-vinda, /)).toBeNull();
  });

  it('403 da API refaz a conta e leva à tela do status', async () => {
    const api = fakeOnboardingApi();
    api.setAccount({ nextStep: 'HOME' });
    api.respondOnceWith('GET', '/v1/home', () => {
      api.setAccount({ nextStep: 'IN_REVIEW' });
      return new Response(
        JSON.stringify({
          type: 'about:blank',
          title: 'x',
          status: 403,
          detail: 'd',
          instance: 'i',
          code: 'ACCOUNT_NOT_APPROVED',
        }),
        { status: 403, headers: { 'content-type': 'application/json' } },
      );
    });
    await renderApp({ api, store: memoryStore({ session: { accessToken: 'a', refreshToken: 'r' } }) });
    await shows('kyc-in-review-screen');
  });
});

describe('sessão e repasse do CPF', () => {
  function Probe() {
    const session = useSession();
    return (
      <>
        <Text testID="reason">{String(session.expiredReason)}</Text>
        <Pressable testID="expire" onPress={() => void session.expireSession()} />
        <Pressable testID="in" onPress={() => void session.signIn({ accessToken: 'a', refreshToken: 'r' })} />
        <Pressable
          testID="token"
          onPress={() => void session.getRefreshToken().then((t) => session.setDraftToken(String(t)))}
        />
      </>
    );
  }

  it('expireSession marca o motivo e apaga a sessão, e signIn apaga o motivo', async () => {
    const store = memoryStore({ session: { accessToken: 'a', refreshToken: 'r' } });
    await render(
      <SessionProvider store={store}>
        <Probe />
      </SessionProvider>,
    );
    await act(async () => fireEvent.press(screen.getByTestId('token')));
    await waitFor(() => expect(store.draft).toBe('r'));
    await act(async () => fireEvent.press(screen.getByTestId('expire')));
    await waitFor(() => expect(screen.getByTestId('reason')).toHaveTextContent('expired'));
    expect(store.session).toBeNull();
    await act(async () => fireEvent.press(screen.getByTestId('in')));
    await waitFor(() => expect(screen.getByTestId('reason')).toHaveTextContent('null'));
  });

  it('o CPF repassado vale uma vez só', async () => {
    let first: string | null = 'inicial';
    let second: string | null = 'inicial';
    function Taker() {
      const prefill = useSignInPrefill();
      prefill.setCpf('52998224725');
      first = prefill.takeCpf();
      second = prefill.takeCpf();
      return null;
    }
    await render(
      <SignInPrefillProvider>
        <Taker />
      </SignInPrefillProvider>,
    );
    expect(first).toBe('52998224725');
    expect(second).toBeNull();
  });
});
