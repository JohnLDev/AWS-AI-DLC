import { render, screen, waitFor } from '@testing-library/react-native';
import Index from '../app/index';
import { QueryProvider } from '../src/shared/query/QueryProvider';
import { SessionProvider } from '../src/shared/session/SessionProvider';
import { memoryStore } from '../test-utils/memoryStore';

describe('rota inicial', () => {
  it('sem sessão e sem rascunho mostra as boas-vindas', async () => {
    await render(
      <QueryProvider>
        <SessionProvider store={memoryStore()}>
          <Index />
        </SessionProvider>
      </QueryProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('welcome-screen')).toBeTruthy());
  });

  it('com rascunho, indica a retomada (tela da U2)', async () => {
    await render(
      <SessionProvider store={memoryStore({ draft: 'd' })}>
        <Index />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('initial-resume-draft')).toBeTruthy());
  });
});
