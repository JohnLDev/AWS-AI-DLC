import {
  exists,
  find,
  isEnabled,
  reopenApp,
  resetApp,
  tap,
  textOf,
  typeInto,
  waitForScreen,
} from '../helpers/app.ts';
import { PASSWORD, createAccountViaApi, finishKycViaApi, newCpf, newCpfEndingWith } from '../helpers/data.ts';
import { signInInApp } from '../helpers/flow.ts';

/**
 * Cenários do acesso no app nativo (U4), com `ADAPTER_KYC=mock` e `ADAPTER_IDENTITY=mock` (scripts/run-e2e.sh).
 * As contas são criadas e levadas ao resultado pela API, para o app só exercitar o login, a saída e a tela inicial.
 */
const INVALID = 'CPF ou senha inválidos.';

beforeEach(async () => {
  await resetApp();
});

describe('login por status da conta (AUT-01, AUT-04, AUT-06)', () => {
  it('conta aprovada entra na tela inicial com o primeiro nome, e a sessão continua ao reabrir (AUT-02)', async () => {
    const cpf = newCpfEndingWith(0);
    await createAccountViaApi(cpf);
    expect(await finishKycViaApi(cpf)).toBe('APROVADA');
    await signInInApp(cpf);
    await waitForScreen('home', 30_000);
    expect(await textOf('home-first-name-text')).toBe('Bem-vinda, Ana');
    await reopenApp();
    await waitForScreen('home', 30_000);
  });

  it('conta negada vai para a tela de negada', async () => {
    const cpf = newCpfEndingWith(5);
    await createAccountViaApi(cpf);
    expect(await finishKycViaApi(cpf)).toBe('NEGADA');
    await signInInApp(cpf);
    await waitForScreen('kyc-declined', 30_000);
  });

  it('conta aguardando a validação retoma o cadastro na tela de validação', async () => {
    const cpf = newCpf();
    await createAccountViaApi(cpf);
    await signInInApp(cpf);
    await waitForScreen('kyc-start', 30_000);
  });
});

describe('erros do login (AUT-01)', () => {
  it('senha errada e CPF sem conta mostram a mesma mensagem', async () => {
    const cpf = newCpf();
    await createAccountViaApi(cpf);
    await signInInApp(cpf, 'senha errada de teste');
    await find('sign-in-error');
    const wrongPassword = await textOf('sign-in-error');
    expect(wrongPassword).toBe(INVALID);
    await typeInto('sign-in-cpf-input', newCpf());
    await typeInto('sign-in-password-input', PASSWORD);
    await tap('sign-in-submit-button');
    await browser.waitUntil(async () => (await textOf('sign-in-error')) === INVALID, { timeout: 15_000 });
    expect(await exists('sign-in-locked-text')).toBe(false);
  });
});

describe('bloqueio progressivo (AUT-05)', () => {
  it('três senhas erradas bloqueiam o login, mesmo com a senha certa, e o botão fica desabilitado', async () => {
    const cpf = newCpf();
    await createAccountViaApi(cpf);
    await signInInApp(cpf, 'senha errada de teste');
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await find('sign-in-error');
      await typeInto('sign-in-password-input', 'senha errada de teste');
      await tap('sign-in-submit-button');
    }
    // A quarta tentativa já encontra o bloqueio, e nem a senha certa passa.
    await find('sign-in-error');
    await typeInto('sign-in-password-input', PASSWORD);
    await tap('sign-in-submit-button');
    await find('sign-in-locked-text');
    expect(await textOf('sign-in-locked-text')).toMatch(
      /^Muitas tentativas\. Tente de novo a partir de \d{2}:\d{2}\.$/,
    );
    await typeInto('sign-in-password-input', PASSWORD);
    expect(await isEnabled('sign-in-submit-button')).toBe(false);
  });
});

describe('saída (AUT-03)', () => {
  it('sair apaga a sessão: volta ao login e, ao reabrir, às boas-vindas', async () => {
    const cpf = newCpf();
    await createAccountViaApi(cpf);
    await signInInApp(cpf);
    await waitForScreen('kyc-start', 30_000);
    await tap('kyc-start-sign-out-button');
    await waitForScreen('sign-in', 30_000);
    await reopenApp();
    await waitForScreen('welcome', 30_000);
  });
});
