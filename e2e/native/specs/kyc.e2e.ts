import { reopenApp, resetApp, tap, textOf, waitForScreen, exists } from '../helpers/app.ts';
import { newCpfEndingWith } from '../helpers/data.ts';
import { createAccountInApp } from '../helpers/flow.ts';

/**
 * Cenários do KYC no app nativo (U3) com `ADAPTER_KYC=mock` e `ADAPTER_PUSH=mock` (scripts/run-e2e.sh): o último
 * dígito do CPF decide o resultado, sem a Didit nem o SDK nativo, que só rodam em aparelho físico.
 * O resultado chega pelo worker (consulta periódica e rotina do mock), com atrasos curtos.
 */
const RESULT_TIMEOUT = 90_000;

beforeEach(async () => {
  await resetApp();
});

async function startVerification() {
  await tap('kyc-start-button');
  await waitForScreen('kyc-waiting', 30_000);
}

describe('resultado pelo CPF do mock (KYC-01 a KYC-05)', () => {
  for (const digit of [0, 4]) {
    it(`CPF terminado em ${digit} é aprovado e chega à home (KYC-04)`, async () => {
      await createAccountInApp(newCpfEndingWith(digit));
      await startVerification();
      await waitForScreen('home', RESULT_TIMEOUT);
    });
  }

  it('CPF terminado em 5 é negado, sem mostrar o motivo (KYC-06)', async () => {
    await createAccountInApp(newCpfEndingWith(5));
    await startVerification();
    await waitForScreen('kyc-declined', RESULT_TIMEOUT);
    expect(await exists('kyc-declined-retry-date-text')).toBe(true);
    expect(await exists('kyc-declined-retry-button')).toBe(false);
  });

  it('CPF terminado em 8 passa por análise e termina aprovado (KYC-07)', async () => {
    await createAccountInApp(newCpfEndingWith(8));
    await startVerification();
    await waitForScreen('kyc-in-review', RESULT_TIMEOUT);
    await browser.waitUntil(
      async () => {
        await reopenApp();
        return exists('home-screen', 8_000);
      },
      { timeout: RESULT_TIMEOUT, interval: 8_000, timeoutMsg: 'a análise não terminou aprovada' },
    );
  });

  it('CPF terminado em 9 passa por análise e termina negado (KYC-07)', async () => {
    await createAccountInApp(newCpfEndingWith(9));
    await startVerification();
    await waitForScreen('kyc-in-review', RESULT_TIMEOUT);
    await browser.waitUntil(
      async () => {
        await reopenApp();
        return exists('kyc-declined-screen', 8_000);
      },
      { timeout: RESULT_TIMEOUT, interval: 8_000, timeoutMsg: 'a análise não terminou negada' },
    );
  });
});

describe('nova tentativa depois da negação (KYC-08)', () => {
  it('antes do prazo só mostra a data, e depois do prazo (20 s no teste) libera a tentativa', async () => {
    await createAccountInApp(newCpfEndingWith(6));
    await startVerification();
    await waitForScreen('kyc-declined', RESULT_TIMEOUT);
    expect(await textOf('kyc-declined-retry-date-text')).toMatch(
      /^Você poderá tentar de novo a partir de \d{2}\/\d{2}\/\d{4}\.$/,
    );
    await browser.waitUntil(
      async () => {
        await reopenApp();
        return exists('kyc-declined-retry-button', 8_000);
      },
      { timeout: 60_000, interval: 8_000, timeoutMsg: 'a nova tentativa não foi liberada' },
    );
    await tap('kyc-declined-retry-button');
    await waitForScreen('kyc-start', 30_000);
    // O CPF continua negado pelo mock: a segunda tentativa volta à tela de negada.
    await startVerification();
    await waitForScreen('kyc-declined', RESULT_TIMEOUT);
  });
});

describe('sessão e retomada', () => {
  it('reabrir o app na tela de início mantém o passo; depois do aviso de conclusão, reabre na espera', async () => {
    await createAccountInApp(newCpfEndingWith(7));
    await reopenApp();
    await waitForScreen('kyc-start', 30_000);
    await startVerification();
    await reopenApp();
    await browser.waitUntil(
      async () => (await exists('kyc-waiting-screen')) || (await exists('kyc-declined-screen')),
      {
        timeout: 30_000,
        timeoutMsg: 'o app não voltou ao passo da conta',
      },
    );
  });
});
