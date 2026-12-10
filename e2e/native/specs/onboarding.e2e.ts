import {
  exists,
  find,
  isEnabled,
  reopenApp,
  resetApp,
  tap,
  textOf,
  typeInto,
  unlabeledElements,
  valueOf,
  waitForScreen,
} from '../helpers/app.ts';
import { createAccountViaApi, newCpf } from '../helpers/data.ts';
import {
  fillPersonalData,
  goTo,
  openAccount,
  submitAddress,
  submitCode,
  submitPersonalData,
  submitPhone,
} from '../helpers/flow.ts';

/** Cenários do cadastro no app nativo (U2), ligados às histórias. */

beforeEach(async () => {
  await resetApp();
});

describe('cadastro completo (CAD-01, CAD-03, CAD-04, CRED-01, CRED-02, CRED-04)', () => {
  it('das boas-vindas à conta criada; os tokens ficam no armazenamento seguro e valem ao reabrir', async () => {
    await goTo('consents', newCpf());
    expect(await isEnabled('consents-create-account-button')).toBe(false);
    await tap('consents-terms-accept-button');
    await find('consents-terms-accepted-text');
    await tap('consents-privacy-accept-button');
    await find('consents-privacy-accepted-text');
    await tap('consents-create-account-button');
    await waitForScreen('kyc-start', 30_000);

    // Os tokens estão no Keychain (iOS) ou no Keystore (Android): reabrindo, o app vai direto para a conta.
    await reopenApp();
    await waitForScreen('kyc-start', 30_000);
  });
});

describe('dados pessoais (CAD-01, CAD-02)', () => {
  it('CPF inválido mostra o erro e não deixa continuar', async () => {
    await openAccount();
    await fillPersonalData('11111111111');
    expect(await textOf('personal-data-cpf-error')).toBe('CPF inválido.');
    expect(await isEnabled('personal-data-continue-button')).toBe(false);
  });

  it('menor de idade é avisado', async () => {
    await openAccount();
    await fillPersonalData(newCpf(), { birthDate: `0101${new Date().getFullYear() - 17}` });
    expect(await textOf('personal-data-birth-date-error')).toBe('É preciso ter pelo menos 18 anos.');
    expect(await isEnabled('personal-data-continue-button')).toBe(false);
  });

  it('CPF já cadastrado mostra a mensagem e o caminho para entrar', async () => {
    const cpf = newCpf();
    await createAccountViaApi(cpf);
    await openAccount();
    await fillPersonalData(cpf);
    await tap('personal-data-continue-button');
    expect(await textOf('personal-data-error')).toBe(
      'Já existe uma conta com esse CPF. Entre com seu CPF e senha.',
    );
    await tap('personal-data-sign-in-button');
    await waitForScreen('sign-in');
  });
});

describe('voltar sem perder dados (CAD-03)', () => {
  it('voltar do endereço mostra os dados pessoais preenchidos', async () => {
    await goTo('address', newCpf());
    await tap('address-back-button');
    await waitForScreen('personal-data');
    expect(await valueOf('personal-data-full-name-input')).toBe('Ana Souza');
    expect(await valueOf('personal-data-email-input')).toBe('ana@example.com');
  });
});

describe('código do celular (CAD-04)', () => {
  it('código errado informa as tentativas, e o reenvio só libera depois de 60 s', async () => {
    await goTo('phone-code', newCpf());
    expect(await isEnabled('phone-code-resend-button')).toBe(false);
    await typeInto('phone-code-code-input', '123456');
    await tap('phone-code-continue-button');
    expect(await textOf('phone-code-error')).toBe('Código incorreto. Restam 4 tentativas.');

    await browser.waitUntil(() => isEnabled('phone-code-resend-button'), {
      timeout: 75_000,
      interval: 2_000,
      timeoutMsg: 'o reenvio não liberou depois de 60 s',
    });
    await tap('phone-code-resend-button');
    await find('phone-code-resent-text');
    await submitCode();
  });
});

describe('rascunho (CAD-05)', () => {
  it('fechar e reabrir o app retoma o cadastro na etapa em que parou', async () => {
    await goTo('phone', newCpf());
    await reopenApp();
    await waitForScreen('resume', 30_000);
    await tap('resume-continue-button');
    await waitForScreen('phone');
    await submitPhone();
  });

  it('recomeçar apaga o rascunho e volta aos dados pessoais vazios', async () => {
    await goTo('address', newCpf());
    await reopenApp();
    await waitForScreen('resume', 30_000);
    await tap('resume-restart-button');
    await tap('resume-restart-confirm-button');
    await waitForScreen('personal-data');
    expect(await valueOf('personal-data-full-name-input')).not.toBe('Ana Souza');
    await reopenApp();
    await waitForScreen('welcome', 30_000);
  });
});

describe('senha (CRED-01)', () => {
  it('senha com o CPF é recusada com o motivo', async () => {
    const cpf = newCpf();
    await goTo('password', cpf);
    await typeInto('password-password-input', `senha${cpf}`);
    await typeInto('password-confirmation-input', `senha${cpf}`);
    await find('password-reason-CONTAINS_CPF');
    expect(await isEnabled('password-continue-button')).toBe(false);
  });
});

describe('aceites (CRED-02)', () => {
  it('com só um documento aceito, não dá para criar a conta', async () => {
    await goTo('consents', newCpf());
    await tap('consents-terms-accept-button');
    await find('consents-terms-accepted-text');
    expect(await exists('consents-privacy-accepted-text')).toBe(false);
    expect(await isEnabled('consents-create-account-button')).toBe(false);
  });
});

describe('acessibilidade (U1-NFR-USA-01)', () => {
  it('todo botão e campo das telas do cadastro tem rótulo', async () => {
    const problems: Record<string, string[]> = {};
    const check = async (screen: string) => {
      const unlabeled = await unlabeledElements();
      if (unlabeled.length) problems[screen] = unlabeled;
    };
    await check('welcome');
    await openAccount();
    await check('personal-data');
    await submitPersonalData(newCpf());
    await check('address');
    await submitAddress();
    await check('phone');
    await submitPhone();
    await check('phone-code');
    await submitCode();
    await check('password');
    expect(problems).toEqual({});
  });
});
