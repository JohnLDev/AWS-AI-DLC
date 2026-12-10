import { find, tap, typeInto, waitForScreen } from './app.ts';
import { ADDRESS, PASSWORD, PERSON, SIMULATED_CODE, newPhone } from './data.ts';

/** Passos do cadastro pelo caminho feliz, usados pelos cenários. */

export async function openAccount() {
  await waitForScreen('welcome');
  await tap('welcome-open-account-button');
  await waitForScreen('personal-data');
}

export async function fillPersonalData(cpf: string, overrides: Partial<typeof PERSON> = {}) {
  const data = { ...PERSON, ...overrides };
  await typeInto('personal-data-full-name-input', data.fullName);
  await typeInto('personal-data-cpf-input', cpf);
  await typeInto('personal-data-birth-date-input', data.birthDate);
  await typeInto('personal-data-email-input', data.email);
  await typeInto('personal-data-income-input', data.income);
}

export async function submitPersonalData(cpf: string) {
  await fillPersonalData(cpf);
  await tap('personal-data-continue-button');
  await waitForScreen('address');
}

export async function submitAddress() {
  await typeInto('address-cep-input', ADDRESS.cep);
  await typeInto('address-street-input', ADDRESS.street);
  await typeInto('address-number-input', ADDRESS.number);
  await typeInto('address-district-input', ADDRESS.district);
  await typeInto('address-city-input', ADDRESS.city);
  await tap(`address-uf-${ADDRESS.uf}-option`);
  await tap('address-continue-button');
  await waitForScreen('phone');
}

export async function submitPhone() {
  await typeInto('phone-number-input', newPhone());
  await tap('phone-continue-button');
  await waitForScreen('phone-code');
}

export async function submitCode(code = SIMULATED_CODE) {
  await typeInto('phone-code-code-input', code);
  await tap('phone-code-continue-button');
  await waitForScreen('password');
}

export async function submitPassword(password = PASSWORD) {
  await typeInto('password-password-input', password);
  await typeInto('password-confirmation-input', password);
  await tap('password-continue-button');
  await waitForScreen('consents');
}

/** Das boas-vindas até a tela indicada. */
export async function goTo(
  screen: 'address' | 'phone' | 'phone-code' | 'password' | 'consents',
  cpf: string,
) {
  await openAccount();
  await submitPersonalData(cpf);
  if (screen === 'address') return;
  await submitAddress();
  if (screen === 'phone') return;
  await submitPhone();
  if (screen === 'phone-code') return;
  await submitCode();
  if (screen === 'password') return;
  await submitPassword();
}
/** Cria a conta pelo app, do cadastro até a tela de início do KYC. */
export async function createAccountInApp(cpf: string) {
  await goTo('consents', cpf);
  await tap('consents-terms-accept-button');
  await find('consents-terms-accepted-text');
  await tap('consents-privacy-accept-button');
  await find('consents-privacy-accepted-text');
  await tap('consents-create-account-button');
  await waitForScreen('kyc-start', 30_000);
}

/** Das boas-vindas à tela de login, preenchendo CPF e senha e tocando em "Entrar". */
export async function signInInApp(cpf: string, password = PASSWORD) {
  await waitForScreen('welcome');
  await tap('welcome-sign-in-button');
  await waitForScreen('sign-in');
  await typeInto('sign-in-cpf-input', cpf);
  await typeInto('sign-in-password-input', password);
  await tap('sign-in-submit-button');
}
