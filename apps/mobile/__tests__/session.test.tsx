import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';
import { resolveInitialRoute, SessionProvider, useSession } from '../src/shared/session/SessionProvider';
import { ErrorBoundary } from '../src/shared/ui/ErrorBoundary';
import { WelcomeScreen } from '../src/shared/ui/WelcomeScreen';
import { memoryStore } from '../test-utils/memoryStore';

// RNTL 14: render e fireEvent são assíncronos.

function Probe() {
  const session = useSession();
  return (
    <>
      <Text testID="status">{`${session.status}:${session.hasDraft}`}</Text>
      <Pressable
        testID="sign-in"
        onPress={() => void session.signIn({ accessToken: 'a', refreshToken: 'r' })}
      />
      <Pressable testID="sign-out" onPress={() => void session.signOut()} />
      <Pressable testID="set-draft" onPress={() => void session.setDraftToken('d')} />
      <Pressable testID="clear-draft" onPress={() => void session.clearDraft()} />
    </>
  );
}

describe('resolveInitialRoute', () => {
  it.each([
    ['loading', false, 'loading'],
    ['authenticated', true, 'account'],
    ['anonymous', true, 'resume-draft'],
    ['anonymous', false, 'welcome'],
  ] as const)('%s com rascunho=%s leva a %s', (status, hasDraft, expected) => {
    expect(resolveInitialRoute(status, hasDraft)).toBe(expected);
  });
});

describe('SessionProvider', () => {
  it('lê a sessão e o rascunho do armazenamento seguro', async () => {
    await render(
      <SessionProvider store={memoryStore({ session: { accessToken: 'a', refreshToken: 'r' }, draft: 'd' })}>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated:true'));
  });

  it('entra, sai, guarda e apaga o rascunho', async () => {
    const store = memoryStore();
    await render(
      <SessionProvider store={store}>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('anonymous:false'));
    await fireEvent.press(screen.getByTestId('sign-in'));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated:false'));
    expect(store.session).toEqual({ accessToken: 'a', refreshToken: 'r' });
    await fireEvent.press(screen.getByTestId('set-draft'));
    await waitFor(() => expect(store.draft).toBe('d'));
    await fireEvent.press(screen.getByTestId('clear-draft'));
    await fireEvent.press(screen.getByTestId('sign-out'));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('anonymous:false'));
    expect(store.session).toBeNull();
    expect(store.draft).toBeNull();
  });

  it('se o armazenamento seguro falhar, segue sem sessão em vez de ficar carregando', async () => {
    const store = memoryStore();
    store.getSession = async () => {
      throw new Error('Keychain error -34018');
    };
    await render(
      <SessionProvider store={store}>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('anonymous:false'));
  });

  it('useSession fora do provider é erro de programação', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(render(<Probe />)).rejects.toThrow('SessionProvider');
  });
});

describe('ErrorBoundary', () => {
  it('mostra a tela genérica sem o detalhe técnico e permite tentar de novo', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    let shouldThrow = true;
    function Bomb() {
      if (shouldThrow) throw new Error('detalhe interno 52998224725');
      return <Text>ok</Text>;
    }
    const onError = jest.fn();
    await render(
      <ErrorBoundary onError={onError}>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(screen.getByTestId('generic-error-screen')).toBeTruthy();
    expect(screen.queryByText(/52998224725/)).toBeNull();
    expect(onError).toHaveBeenCalled();
    shouldThrow = false;
    await fireEvent.press(screen.getByTestId('generic-error-retry-button'));
    expect(screen.getByText('ok')).toBeTruthy();
  });
});

describe('WelcomeScreen', () => {
  it('tem rótulos de acessibilidade e chama as ações', async () => {
    const onOpenAccount = jest.fn();
    const onSignIn = jest.fn();
    await render(<WelcomeScreen onOpenAccount={onOpenAccount} onSignIn={onSignIn} />);
    await fireEvent.press(screen.getByLabelText('Abrir conta'));
    await fireEvent.press(screen.getByLabelText('Já tenho conta'));
    expect(onOpenAccount).toHaveBeenCalled();
    expect(onSignIn).toHaveBeenCalled();
  });

  it('sem ações, os botões ficam desabilitados', async () => {
    await render(<WelcomeScreen />);
    expect(screen.getByTestId('welcome-open-account-button')).toBeDisabled();
  });
});
