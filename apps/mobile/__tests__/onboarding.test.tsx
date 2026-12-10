import { act, fireEvent, screen, waitFor } from 'expo-router/testing-library';
import { fakeOnboardingApi, type FakeOnboardingApi } from '../test-utils/fakeOnboardingApi';
import { memoryStore } from '../test-utils/memoryStore';
import { renderApp } from '../test-utils/renderApp';

// RNTL 14: render e fireEvent são assíncronos. As rotas são as reais do app; o backend é simulado.

const PASSWORD = 'cavalo azul bateria grampo';
const CPF = '52998224725';

const byId = (id: string) => screen.getByTestId(id);
const press = async (id: string) => fireEvent.press(byId(id));
async function type(id: string, text: string) {
  await fireEvent.changeText(byId(id), text);
  await fireEvent(byId(id), 'blur');
}
const shows = (id: string) => waitFor(() => expect(byId(id)).toBeTruthy());

async function fillPersonalData(
  overrides: Partial<Record<'name' | 'cpf' | 'birth' | 'email' | 'income', string>> = {},
) {
  await type('personal-data-full-name-input', overrides.name ?? 'Ana Souza');
  await type('personal-data-cpf-input', overrides.cpf ?? CPF);
  await type('personal-data-birth-date-input', overrides.birth ?? '15031990');
  await type('personal-data-email-input', overrides.email ?? 'ana@example.com');
  await type('personal-data-income-input', overrides.income ?? '500000');
}

async function fillAddress() {
  await type('address-cep-input', '01310100');
  await type('address-street-input', 'Av. Paulista');
  await type('address-number-input', '1000');
  await type('address-district-input', 'Bela Vista');
  await type('address-city-input', 'São Paulo');
  await press('address-uf-SP-option');
}

async function continueTo(button: string, next: string) {
  await waitFor(() => expect(byId(button)).toBeEnabled());
  await press(button);
  await shows(next);
}

/** Do início até a tela indicada, pelo caminho feliz. */
async function goThrough(
  until: 'address' | 'phone' | 'phone-code' | 'password' | 'consents',
  api?: FakeOnboardingApi,
) {
  const app = await renderApp({ api });
  await shows('welcome-screen');
  await press('welcome-open-account-button');
  await shows('personal-data-screen');
  await fillPersonalData();
  await continueTo('personal-data-continue-button', 'address-screen');
  if (until === 'address') return app;
  await fillAddress();
  await continueTo('address-continue-button', 'phone-screen');
  if (until === 'phone') return app;
  await type('phone-number-input', '11912345678');
  await continueTo('phone-continue-button', 'phone-code-screen');
  if (until === 'phone-code') return app;
  await type('phone-code-code-input', '000000');
  await continueTo('phone-code-continue-button', 'password-screen');
  if (until === 'password') return app;
  await type('password-password-input', PASSWORD);
  await type('password-confirmation-input', PASSWORD);
  await continueTo('password-continue-button', 'consents-screen');
  return app;
}

describe('cadastro: fluxo completo (CAD-01..05, CRED-01..04)', () => {
  it('das boas-vindas à conta criada, com os tokens no armazenamento seguro e sem a senha', async () => {
    const app = await goThrough('consents');
    expect(byId('consents-create-account-button')).toBeDisabled();
    await press('consents-terms-accept-button');
    await shows('consents-terms-accepted-text');
    await press('consents-privacy-accept-button');
    await shows('consents-privacy-accepted-text');
    await continueTo('consents-create-account-button', 'kyc-start-screen');

    expect(app.store.session).toEqual({ accessToken: 'access-1', refreshToken: 'refresh-1' });
    expect(app.store.draft).toBeNull();
    expect(JSON.stringify(app.store)).not.toContain(PASSWORD);
    // A senha só sai do app nas chamadas de checagem e de criação da conta.
    const withPassword = app.api.calls
      .filter((c) => JSON.stringify(c.body ?? '').includes(PASSWORD))
      .map((c) => c.path);
    expect(withPassword).toEqual(['/v1/password-checks', '/v1/accounts']);
    const personal = app.api.calls.find((c) => c.path.endsWith('/personal-data'));
    expect(personal?.body).toEqual({
      fullName: 'Ana Souza',
      cpf: CPF,
      birthDate: '1990-03-15',
      email: 'ana@example.com',
      monthlyIncomeCents: 500000,
    });
  });
});

describe('dados pessoais (CAD-01, CAD-02)', () => {
  it('CPF inválido mostra o erro no campo e mantém o botão desabilitado', async () => {
    await renderApp({ initialUrl: '/onboarding/personal-data' });
    await shows('personal-data-screen');
    await fillPersonalData({ cpf: '11111111111' });
    await shows('personal-data-cpf-error');
    expect(byId('personal-data-cpf-error')).toHaveTextContent('CPF inválido.');
    expect(byId('personal-data-continue-button')).toBeDisabled();
  });

  it('aplica as máscaras de CPF, data e renda', async () => {
    await renderApp({ initialUrl: '/onboarding/personal-data' });
    await shows('personal-data-screen');
    await fillPersonalData();
    expect(byId('personal-data-cpf-input').props.value).toBe('529.982.247-25');
    expect(byId('personal-data-birth-date-input').props.value).toBe('15/03/1990');
    expect(byId('personal-data-income-input').props.value).toBe('R$ 5.000,00');
  });

  it('menor de 18 anos é avisado antes de enviar', async () => {
    const year = new Date().getFullYear() - 17;
    await renderApp({ initialUrl: '/onboarding/personal-data' });
    await shows('personal-data-screen');
    await fillPersonalData({ birth: `0101${year}` });
    await shows('personal-data-birth-date-error');
    expect(byId('personal-data-birth-date-error')).toHaveTextContent('É preciso ter pelo menos 18 anos.');
  });

  it('CPF já cadastrado mostra a mensagem e o botão Entrar, que leva ao login', async () => {
    const api = fakeOnboardingApi();
    api.registeredCpfs.add(CPF);
    await renderApp({ api, initialUrl: '/onboarding/personal-data' });
    await shows('personal-data-screen');
    await fillPersonalData();
    await waitFor(() => expect(byId('personal-data-continue-button')).toBeEnabled());
    await press('personal-data-continue-button');
    await shows('personal-data-error');
    expect(byId('personal-data-error')).toHaveTextContent(
      'Já existe uma conta com esse CPF. Entre com seu CPF e senha.',
    );
    await press('personal-data-sign-in-button');
    await shows('sign-in-screen');
  });
});

describe('voltar sem perder dados (CAD-03)', () => {
  it('voltar do endereço mostra os dados pessoais já informados', async () => {
    await goThrough('address');
    await press('address-back-button');
    await shows('personal-data-screen');
    expect(byId('personal-data-full-name-input').props.value).toBe('Ana Souza');
    expect(byId('personal-data-cpf-input').props.value).toBe('529.982.247-25');
  });
});

describe('código do celular (CAD-04)', () => {
  it('código errado informa as tentativas restantes, e o reenvio só libera depois de 60 s', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const app = await goThrough('phone-code');
      expect(byId('phone-code-resend-button')).toBeDisabled();
      await type('phone-code-code-input', '123456');
      await press('phone-code-continue-button');
      await shows('phone-code-error');
      expect(byId('phone-code-error')).toHaveTextContent('Código incorreto. Restam 4 tentativas.');

      await act(async () => {
        jest.advanceTimersByTime(61_000);
      });
      await waitFor(() => expect(byId('phone-code-resend-button')).toBeEnabled());
      await press('phone-code-resend-button');
      await shows('phone-code-resent-text');
      expect(app.api.calls.filter((c) => c.path.endsWith('/phone-codes'))).toHaveLength(2);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('senha (CRED-01)', () => {
  it('senha com o CPF mostra o motivo; confirmação diferente mostra o erro', async () => {
    await goThrough('password');
    await type('password-password-input', `senha${CPF}`);
    await shows('password-reason-CONTAINS_CPF');
    await type('password-confirmation-input', 'outra coisa');
    await shows('password-confirmation-error');
    expect(byId('password-continue-button')).toBeDisabled();
  });

  it('senha vazada é recusada com a mensagem própria', async () => {
    const api = fakeOnboardingApi();
    api.breached.add(PASSWORD);
    await goThrough('password', api);
    await type('password-password-input', PASSWORD);
    await type('password-confirmation-input', PASSWORD);
    await press('password-continue-button');
    await shows('password-error');
    expect(byId('password-error')).toHaveTextContent('Essa senha apareceu em vazamentos. Escolha outra.');
  });
});

describe('aceites (CRED-02)', () => {
  it('com só um documento aceito, Criar conta continua desabilitado', async () => {
    await goThrough('consents');
    await press('consents-terms-accept-button');
    await shows('consents-terms-accepted-text');
    expect(byId('consents-create-account-button')).toBeDisabled();
  });
});

describe('retomada do rascunho (CAD-05)', () => {
  function seeded() {
    const api = fakeOnboardingApi();
    api.seedDraft('saved-token', {
      personalData: {
        fullName: 'Ana Souza',
        cpf: CPF,
        birthDate: '1990-03-15',
        email: 'ana@example.com',
        monthlyIncomeCents: 500000,
      },
    });
    return { api, store: memoryStore({ draft: 'saved-token' }) };
  }

  it('ao abrir o app com rascunho, continua na primeira etapa incompleta com os dados salvos', async () => {
    const { api, store } = seeded();
    await renderApp({ api, store });
    await shows('resume-screen');
    await press('resume-continue-button');
    await shows('address-screen');
    await press('address-back-button');
    await shows('personal-data-screen');
    await waitFor(() => expect(byId('personal-data-full-name-input').props.value).toBe('Ana Souza'));
  });

  it('recomeçar pede confirmação e apaga o rascunho no backend e no aparelho', async () => {
    const { api, store } = seeded();
    await renderApp({ api, store });
    await shows('resume-screen');
    await press('resume-restart-button');
    await press('resume-restart-confirm-button');
    await shows('personal-data-screen');
    expect(api.drafts.has('saved-token')).toBe(false);
    expect(store.draft).toBeNull();
    expect(byId('personal-data-full-name-input').props.value).toBe('');
  });

  it('rascunho expirado volta às boas-vindas e apaga o token', async () => {
    const store = memoryStore({ draft: 'expired-token' });
    await renderApp({ store });
    await shows('welcome-screen');
    expect(store.draft).toBeNull();
  });

  it('app reaberto nos aceites: sem a senha em memória, Criar conta leva de volta à senha', async () => {
    const api = fakeOnboardingApi();
    api.seedDraft('saved-token', {
      personalData: {
        fullName: 'Ana Souza',
        cpf: CPF,
        birthDate: '1990-03-15',
        email: 'ana@example.com',
        monthlyIncomeCents: 500000,
      },
      address: {
        cep: '01310100',
        street: 'Av. Paulista',
        number: '1000',
        complement: undefined,
        district: 'Bela Vista',
        city: 'São Paulo',
        uf: 'SP',
      },
      phone: '+5511912345678',
      phoneVerified: true,
      consents: [
        { documentType: 'TERMS_OF_USE', documentVersion: '1.0.0', acceptedAt: '2026-12-10T12:00:00.000Z' },
        { documentType: 'PRIVACY_POLICY', documentVersion: '1.0.0', acceptedAt: '2026-12-10T12:00:00.000Z' },
      ],
    });
    await renderApp({
      api,
      store: memoryStore({ draft: 'saved-token' }),
      initialUrl: '/onboarding/consents',
    });
    await shows('consents-screen');
    await continueTo('consents-create-account-button', 'password-screen');
    expect(api.calls.some((c) => c.path === '/v1/accounts')).toBe(false);
  });
});

describe('acessibilidade (U1-NFR-USA-01)', () => {
  it('todo botão e campo das telas do cadastro tem rótulo', async () => {
    // As telas anteriores continuam montadas na pilha: a busca cobre as seis etapas.
    await goThrough('consents');
    await shows('consents-terms-accept-button');
    const interactive = screen.container.queryAll(
      (node) =>
        typeof node.type === 'string' &&
        (node.props.accessibilityRole === 'button' ||
          node.props.accessibilityRole === 'radio' ||
          typeof node.props.onChangeText === 'function'),
    );
    expect(interactive.length).toBeGreaterThan(30);
    const unlabeled = interactive
      .filter((node) => !node.props.accessibilityLabel)
      .map((node) => node.props.testID);
    expect(unlabeled).toEqual([]);
  });
});
