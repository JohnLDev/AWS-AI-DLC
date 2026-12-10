import { NEXT_STEPS, type AccountView } from '@kyc/shared';
import { act, fireEvent, screen, waitFor } from 'expo-router/testing-library';
import { formatDate } from '../src/features/kyc/messages';
import { routeForNextStep } from '../src/features/kyc/routes';
import { fakeKycAdapters } from '../test-utils/fakeKycAdapters';
import { fakeOnboardingApi } from '../test-utils/fakeOnboardingApi';
import { memoryStore } from '../test-utils/memoryStore';
import { renderApp } from '../test-utils/renderApp';

const SESSION = { accessToken: 'a', refreshToken: 'r' };
const signedIn = () => memoryStore({ session: SESSION });

async function open(
  account: Partial<AccountView> = {},
  options: { kyc?: ReturnType<typeof fakeKycAdapters>; url?: string; provider?: 'didit' | 'mock' } = {},
) {
  const api = fakeOnboardingApi();
  api.setAccount(account);
  if (options.provider) api.kyc.provider = options.provider;
  const kyc = options.kyc ?? fakeKycAdapters();
  const app = await renderApp({ store: signedIn(), api, kyc, initialUrl: options.url });
  return { ...app, api, kyc };
}

const callsTo = (api: ReturnType<typeof fakeOnboardingApi>, method: string, path: string) =>
  api.calls.filter((call) => call.method === method && call.path === path);

describe('mapa do nextStep para a rota', () => {
  it.each([
    ['START_KYC', '/kyc/start'],
    ['WAIT_RESULT', '/kyc/waiting'],
    ['IN_REVIEW', '/kyc/in-review'],
    ['HOME', '/home'],
    ['DECLINED_RETRY_LATER', '/kyc/declined'],
    ['DECLINED_CAN_RETRY', '/kyc/declined'],
    ['DECLINED_FINAL', '/kyc/declined'],
  ] as const)('%s leva a %s', (nextStep, route) => {
    expect(routeForNextStep(nextStep)).toBe(route);
  });

  it('é total sobre os valores do backend', () => {
    for (const step of NEXT_STEPS) expect(routeForNextStep(step)).toMatch(/^\//);
  });

  it('formata a data em pt-BR', () => {
    expect(formatDate(new Date(2027, 2, 5, 12).toISOString())).toBe('05/03/2027');
  });
});

describe('rota inicial com sessão', () => {
  it.each([
    ['START_KYC', 'kyc-start-screen'],
    ['WAIT_RESULT', 'kyc-waiting-screen'],
    ['IN_REVIEW', 'kyc-in-review-screen'],
    ['HOME', 'home-screen'],
    ['DECLINED_RETRY_LATER', 'kyc-declined-screen'],
    ['DECLINED_CAN_RETRY', 'kyc-declined-screen'],
    ['DECLINED_FINAL', 'kyc-declined-screen'],
  ] as const)('%s abre %s', async (nextStep, testID) => {
    await open({ nextStep, retryAvailableAt: '2027-03-05T12:00:00.000Z' });
    await waitFor(() => expect(screen.getByTestId(testID)).toBeTruthy());
  });

  it('uma tela fora do passo da conta redireciona', async () => {
    await open({ nextStep: 'DECLINED_FINAL', status: 'NEGADA' }, { url: '/home' });
    await waitFor(() => expect(screen.getByTestId('kyc-declined-screen')).toBeTruthy());
  });

  it('a conta aprovada que abre a tela de início vai para a home', async () => {
    await open({ nextStep: 'HOME', status: 'APROVADA' }, { url: '/kyc/start' });
    await waitFor(() => expect(screen.getByTestId('home-screen')).toBeTruthy());
    expect(screen.getByText('Sua conta foi aprovada.')).toBeTruthy();
  });

  it('falha de rede mostra a mensagem e o botão de nova consulta, e não deixa a tela em branco', async () => {
    const api = fakeOnboardingApi();
    api.respondOnce('GET', '/v1/accounts/me', 503, 'PROVIDER_UNAVAILABLE');
    api.respondOnce('GET', '/v1/accounts/me', 503, 'PROVIDER_UNAVAILABLE');
    await renderApp({ store: signedIn(), api });
    await waitFor(() => expect(screen.getByTestId('index-load-error')).toBeTruthy(), { timeout: 5000 });
    expect(screen.getByTestId('index-load-error')).toHaveTextContent(/Serviço temporariamente indisponível/);
    await fireEvent.press(screen.getByTestId('index-load-retry-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-start-screen')).toBeTruthy());
  });
});

describe('tela de início do KYC (KYC-01 e KYC-02)', () => {
  async function ready(account: Partial<AccountView> = {}, options: Parameters<typeof open>[1] = {}) {
    const ctx = await open(account, options);
    await waitFor(() => expect(screen.getByTestId('kyc-start-button')).toBeTruthy());
    return ctx;
  }

  it('pede o push e a câmera, abre o SDK com o token da sessão e avisa a conclusão', async () => {
    const { api, kyc } = await ready();
    await fireEvent.press(screen.getByTestId('kyc-start-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-screen')).toBeTruthy());
    expect(kyc.calls.requestPush).toHaveBeenCalledTimes(1);
    expect(kyc.calls.requestCamera).toHaveBeenCalledTimes(1);
    expect(kyc.calls.startVerification).toHaveBeenCalledWith('sdk-token-1');
    expect(api.kyc.sdkCompletions).toEqual(['Pending']);
    expect(callsTo(api, 'POST', '/v1/kyc/sessions')).toHaveLength(1);
  });

  it('registra o token de push com a plataforma', async () => {
    const { api } = await ready();
    await fireEvent.press(screen.getByTestId('kyc-start-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-screen')).toBeTruthy());
    expect(api.kyc.pushTokens).toEqual([{ token: 'ExponentPushToken[fakefakefakefake1]', platform: 'ios' }]);
  });

  it('permissão de push negada não impede a validação', async () => {
    const kyc = fakeKycAdapters({ askResult: 'denied' });
    const { api } = await ready({}, { kyc });
    await fireEvent.press(screen.getByTestId('kyc-start-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-screen')).toBeTruthy());
    expect(api.kyc.pushTokens).toEqual([]);
    expect(screen.getByTestId('kyc-waiting-screen')).toBeTruthy();
  });

  it.each([
    ['simulador', { physicalDevice: false }],
    ['sem projectId do Expo', { projectId: undefined }],
  ])('push silencioso em %s', async (_name, options) => {
    const kyc = fakeKycAdapters(options);
    const { api } = await ready({}, { kyc });
    await fireEvent.press(screen.getByTestId('kyc-start-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-screen')).toBeTruthy());
    expect(api.kyc.pushTokens).toEqual([]);
  });

  it('falha ao obter o token do Expo não aparece para a pessoa', async () => {
    const kyc = fakeKycAdapters();
    kyc.state.tokenError = new Error('no network');
    await ready({}, { kyc });
    await fireEvent.press(screen.getByTestId('kyc-start-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-screen')).toBeTruthy());
  });

  it('câmera negada: explica, oferece as configurações e não chama o backend (R-APP-04)', async () => {
    const kyc = fakeKycAdapters({ camera: false });
    const { api } = await ready({}, { kyc });
    await fireEvent.press(screen.getByTestId('kyc-start-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-start-camera-denied-text')).toBeTruthy());
    expect(screen.getByTestId('kyc-start-camera-denied-text')).toHaveTextContent(
      /A câmera é usada para fotografar/,
    );
    expect(callsTo(api, 'POST', '/v1/kyc/sessions')).toHaveLength(0);
    await fireEvent.press(screen.getByTestId('kyc-start-settings-button'));
    expect(kyc.calls.openSettings).toHaveBeenCalledTimes(1);
  });

  it('o SDK devolve câmera negada: mesma explicação', async () => {
    const kyc = fakeKycAdapters({ sdk: { kind: 'CAMERA_DENIED' } });
    const { api } = await ready({}, { kyc });
    await fireEvent.press(screen.getByTestId('kyc-start-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-start-camera-denied-text')).toBeTruthy());
    expect(api.kyc.sdkCompletions).toEqual([]);
  });

  it('SDK cancelado volta ao início, pronto para iniciar de novo, sem avisar o backend', async () => {
    const kyc = fakeKycAdapters({ sdk: { kind: 'CANCELLED' } });
    const { api } = await ready({}, { kyc });
    await fireEvent.press(screen.getByTestId('kyc-start-button'));
    await waitFor(() => expect(kyc.calls.startVerification).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('kyc-start-button')).toBeEnabled());
    expect(screen.queryByTestId('kyc-start-error')).toBeNull();
    expect(api.kyc.sdkCompletions).toEqual([]);
    await fireEvent.press(screen.getByTestId('kyc-start-button'));
    await waitFor(() => expect(kyc.calls.startVerification).toHaveBeenCalledTimes(2));
  });

  it('erro do SDK mostra a mensagem (R-APP-05)', async () => {
    const kyc = fakeKycAdapters({ sdk: { kind: 'ERROR' } });
    await ready({}, { kyc });
    await fireEvent.press(screen.getByTestId('kyc-start-button'));
    await waitFor(() =>
      expect(screen.getByTestId('kyc-start-error')).toHaveTextContent(/Não foi possível abrir a validação/),
    );
  });

  it('Didit indisponível (503): mensagem e a conta continua como estava', async () => {
    const { api } = await ready();
    api.respondOnce('POST', '/v1/kyc/sessions', 503, 'PROVIDER_UNAVAILABLE');
    await fireEvent.press(screen.getByTestId('kyc-start-button'));
    await waitFor(() =>
      expect(screen.getByTestId('kyc-start-error')).toHaveTextContent(/Não foi possível iniciar agora/),
    );
    expect(api.kyc.sdkCompletions).toEqual([]);
    expect(screen.getByTestId('kyc-start-button')).toBeEnabled();
  });

  it('KYC_NOT_ALLOWED refaz a consulta e navega pelo nextStep', async () => {
    const { api } = await ready();
    api.setAccount({ status: 'APROVADA', nextStep: 'HOME' });
    await fireEvent.press(screen.getByTestId('kyc-start-button'));
    await waitFor(() => expect(screen.getByTestId('home-screen')).toBeTruthy());
  });

  it('com o provedor mock o SDK não é aberto, mas o aviso de conclusão é enviado', async () => {
    const { api, kyc } = await ready({}, { provider: 'mock' });
    await fireEvent.press(screen.getByTestId('kyc-start-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-screen')).toBeTruthy());
    expect(kyc.calls.startVerification).not.toHaveBeenCalled();
    expect(api.kyc.sdkCompletions).toHaveLength(1);
  });

  it('falha no aviso de conclusão: a nova tentativa repete só o aviso', async () => {
    const { api, kyc } = await ready();
    api.respondOnce('POST', '/v1/kyc/sessions/current/sdk-completions', 500, 'INTERNAL_ERROR');
    await fireEvent.press(screen.getByTestId('kyc-start-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-start-error')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('kyc-start-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-screen')).toBeTruthy());
    expect(callsTo(api, 'POST', '/v1/kyc/sessions')).toHaveLength(1);
    expect(kyc.calls.startVerification).toHaveBeenCalledTimes(1);
  });

  it('dois toques seguidos abrem uma só sessão', async () => {
    const { api } = await ready();
    const button = screen.getByTestId('kyc-start-button');
    await fireEvent.press(button);
    await fireEvent.press(button);
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-screen')).toBeTruthy());
    expect(callsTo(api, 'POST', '/v1/kyc/sessions')).toHaveLength(1);
  });
});

describe('push em toda abertura autenticada (R-PSH-03)', () => {
  it('com a permissão já concedida, registra o token sem pedir de novo', async () => {
    const kyc = fakeKycAdapters({ permission: 'granted' });
    const { api } = await open({}, { kyc });
    await waitFor(() => expect(api.kyc.pushTokens).toHaveLength(1));
    expect(kyc.calls.requestPush).not.toHaveBeenCalled();
    expect(kyc.calls.foreground).toHaveBeenCalled();
  });

  it('sem decisão da pessoa, a abertura não pede a permissão', async () => {
    const kyc = fakeKycAdapters({ permission: 'undetermined' });
    const { api } = await open({}, { kyc });
    await waitFor(() => expect(screen.getByTestId('kyc-start-screen')).toBeTruthy());
    expect(kyc.calls.requestPush).not.toHaveBeenCalled();
    expect(api.kyc.pushTokens).toEqual([]);
  });

  it('a troca do token do sistema registra o novo token', async () => {
    const kyc = fakeKycAdapters({ permission: 'granted' });
    const { api } = await open({}, { kyc });
    await waitFor(() => expect(api.kyc.pushTokens).toHaveLength(1));
    kyc.state.token = 'ExponentPushToken[fakefakefakefake2]';
    await act(async () => kyc.emitTokenChanged());
    await waitFor(() => expect(api.kyc.pushTokens).toHaveLength(2));
    expect(api.kyc.pushTokens[1]?.token).toBe('ExponentPushToken[fakefakefakefake2]');
  });

  it('tocar na notificação refaz a consulta e navega pelo nextStep', async () => {
    const kyc = fakeKycAdapters();
    const { api } = await open({ nextStep: 'IN_REVIEW', status: 'EM_ANALISE' }, { kyc });
    await waitFor(() => expect(screen.getByTestId('kyc-in-review-screen')).toBeTruthy());
    api.setAccount({ nextStep: 'HOME', status: 'APROVADA' });
    await act(async () => kyc.emitNotificationOpened());
    await waitFor(() => expect(screen.getByTestId('home-screen')).toBeTruthy());
  });
});

describe('tela de espera (R-APP-03)', () => {
  beforeEach(() => {
    jest.useFakeTimers({ advanceTimers: true });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const polls = (api: ReturnType<typeof fakeOnboardingApi>) => callsTo(api, 'GET', '/v1/accounts/me').length;

  it('consulta a cada 5 s por 3 minutos e depois para, mostrando que a pessoa será avisada', async () => {
    const kyc = fakeKycAdapters({ permission: 'granted' });
    const { api } = await open({ nextStep: 'WAIT_RESULT' }, { kyc });
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-screen')).toBeTruthy());
    await waitFor(() => expect(api.kyc.pushTokens).toHaveLength(1));
    expect(screen.queryByTestId('kyc-waiting-later-text')).toBeNull();
    const before = polls(api);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(15_000);
    });
    expect(polls(api)).toBeGreaterThanOrEqual(before + 2);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(170_000);
    });
    await waitFor(() =>
      expect(screen.getByTestId('kyc-waiting-later-text')).toHaveTextContent(/Avisaremos você/),
    );
    const stopped = polls(api);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60_000);
    });
    expect(polls(api)).toBe(stopped);
  });

  it('sem push, o texto manda voltar mais tarde', async () => {
    const kyc = fakeKycAdapters({ physicalDevice: false });
    await open({ nextStep: 'WAIT_RESULT' }, { kyc });
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-screen')).toBeTruthy());
    await act(async () => {
      await jest.advanceTimersByTimeAsync(181_000);
    });
    await waitFor(() =>
      expect(screen.getByTestId('kyc-waiting-later-text')).toHaveTextContent(/Volte mais tarde/),
    );
  });

  it('quando o resultado chega, navega sozinha', async () => {
    const { api } = await open({ nextStep: 'WAIT_RESULT' });
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-screen')).toBeTruthy());
    api.setAccount({ nextStep: 'HOME', status: 'APROVADA' });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(6_000);
    });
    await waitFor(() => expect(screen.getByTestId('home-screen')).toBeTruthy());
  });

  it('com resultado atrasado oferece validar de novo, e a validação volta à espera', async () => {
    const { api, kyc } = await open({ nextStep: 'WAIT_RESULT', resultDelayed: true });
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-delayed-text')).toBeTruthy());
    expect(screen.queryByTestId('kyc-waiting-later-text')).toBeNull();
    await fireEvent.press(screen.getByTestId('kyc-waiting-restart-button'));
    await waitFor(() => expect(kyc.calls.startVerification).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(api.kyc.sdkCompletions).toHaveLength(1));
    // A espera recomeça: a consulta volta a ser a de uma conta sem atraso.
    await waitFor(() => expect(screen.queryByTestId('kyc-waiting-delayed-text')).toBeNull());
    expect(screen.getByTestId('kyc-waiting-screen')).toBeTruthy();
  });

  it('erro ao validar de novo aparece na tela de espera', async () => {
    const { api } = await open({ nextStep: 'WAIT_RESULT', resultDelayed: true });
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-restart-button')).toBeTruthy());
    api.respondOnce('POST', '/v1/kyc/sessions', 503, 'PROVIDER_UNAVAILABLE');
    await fireEvent.press(screen.getByTestId('kyc-waiting-restart-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-error')).toBeTruthy());
  });

  it('câmera negada ao validar de novo', async () => {
    const kyc = fakeKycAdapters({ camera: false });
    await open({ nextStep: 'WAIT_RESULT', resultDelayed: true }, { kyc });
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-restart-button')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('kyc-waiting-restart-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-waiting-camera-denied-text')).toBeTruthy());
  });
});

describe('em análise e aprovada', () => {
  it('a tela em análise promete o aviso', async () => {
    await open({ nextStep: 'IN_REVIEW', status: 'EM_ANALISE' });
    await waitFor(() => expect(screen.getByTestId('kyc-in-review-screen')).toBeTruthy());
    expect(screen.getByText('Seu cadastro está em análise')).toBeTruthy();
    expect(screen.getByText('Avisaremos você quando houver resultado.')).toBeTruthy();
  });
});

describe('conta negada (KYC-08)', () => {
  const declined = (nextStep: AccountView['nextStep'], extras: Partial<AccountView> = {}) => ({
    status: 'NEGADA' as const,
    nextStep,
    ...extras,
  });

  it('antes do prazo mostra a data e não mostra o botão nem o motivo', async () => {
    await open(
      declined('DECLINED_RETRY_LATER', { retryAvailableAt: new Date(2027, 2, 5, 12).toISOString() }),
    );
    await waitFor(() => expect(screen.getByTestId('kyc-declined-retry-date-text')).toBeTruthy());
    expect(screen.getByTestId('kyc-declined-retry-date-text')).toHaveTextContent(
      /Você poderá tentar de novo a partir de 05\/03\/2027\./,
    );
    expect(screen.queryByTestId('kyc-declined-retry-button')).toBeNull();
    expect(screen.queryByText(/motivo|documento ilegível|fraude/i)).toBeNull();
  });

  it('com a nova tentativa liberada, o botão leva à tela de início', async () => {
    const { api } = await open(declined('DECLINED_CAN_RETRY', { retriesLeft: 2 }));
    await waitFor(() => expect(screen.getByTestId('kyc-declined-retry-button')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('kyc-declined-retry-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-start-screen')).toBeTruthy());
    expect(callsTo(api, 'POST', '/v1/accounts/me/kyc-retries')).toHaveLength(1);
    expect(api.kyc.account.retriesLeft).toBe(1);
  });

  it('prazo ainda não vencido no servidor: mostra o erro e atualiza a data', async () => {
    const { api } = await open(declined('DECLINED_CAN_RETRY'));
    await waitFor(() => expect(screen.getByTestId('kyc-declined-retry-button')).toBeTruthy());
    api.respondOnce('POST', '/v1/accounts/me/kyc-retries', 422, 'RETRY_TOO_EARLY', {
      retryAt: new Date(2027, 2, 5, 12).toISOString(),
    });
    api.setAccount(
      declined('DECLINED_RETRY_LATER', { retryAvailableAt: new Date(2027, 2, 5, 12).toISOString() }),
    );
    await fireEvent.press(screen.getByTestId('kyc-declined-retry-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-declined-retry-date-text')).toBeTruthy());
    expect(screen.getByTestId('kyc-declined-retry-date-text')).toHaveTextContent(/05\/03\/2027/);
  });

  it('limite de tentativas atingido: vai para o texto final', async () => {
    const { api } = await open(declined('DECLINED_CAN_RETRY'));
    await waitFor(() => expect(screen.getByTestId('kyc-declined-retry-button')).toBeTruthy());
    api.respondOnce('POST', '/v1/accounts/me/kyc-retries', 422, 'RETRY_LIMIT_REACHED');
    api.setAccount(declined('DECLINED_FINAL', { retriesLeft: 0 }));
    await fireEvent.press(screen.getByTestId('kyc-declined-retry-button'));
    await waitFor(() => expect(screen.getByTestId('kyc-declined-final-text')).toBeTruthy());
    expect(screen.getByTestId('kyc-declined-final-text')).toHaveTextContent(/A negação é definitiva/);
  });

  it('negação definitiva não oferece nova tentativa', async () => {
    await open(declined('DECLINED_FINAL', { retriesLeft: 0 }));
    await waitFor(() => expect(screen.getByTestId('kyc-declined-final-text')).toBeTruthy());
    expect(screen.queryByTestId('kyc-declined-retry-button')).toBeNull();
  });
});
