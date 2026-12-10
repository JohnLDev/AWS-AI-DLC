import { screen, waitFor } from 'expo-router/testing-library';
import { memoryStore } from '../test-utils/memoryStore';
import { renderApp } from '../test-utils/renderApp';

describe('rota inicial', () => {
  it('sem sessão e sem rascunho mostra as boas-vindas com as duas ações habilitadas', async () => {
    await renderApp();
    await waitFor(() => expect(screen.getByTestId('welcome-screen')).toBeTruthy());
    expect(screen.getByTestId('welcome-open-account-button')).toBeEnabled();
    expect(screen.getByTestId('welcome-sign-in-button')).toBeEnabled();
  });

  it('com sessão, vai para a tela provisória da conta (U3)', async () => {
    await renderApp({ store: memoryStore({ session: { accessToken: 'a', refreshToken: 'r' } }) });
    await waitFor(() => expect(screen.getByTestId('kyc-start-screen')).toBeTruthy());
  });
});
