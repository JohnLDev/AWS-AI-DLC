import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ARTIFACTS_DIR = path.join(here, 'artifacts');
export const BUILD_DIR = path.join(here, 'build');
// O serviço do Appium grava `wdio-appium.log` dentro de `logPath`.
const APPIUM_LOG = path.join(ARTIFACTS_DIR, 'wdio-appium.log');

/** Configuração comum do iOS e do Android (NFR-TST-07). Os artefatos só ficam guardados em falha. */
export const sharedConfig: Omit<WebdriverIO.Config, 'capabilities'> = {
  runner: 'local',
  tsConfigPath: path.join(here, 'tsconfig.json'),
  specs: [path.join(here, 'specs/**/*.e2e.ts')],
  maxInstances: 1,
  logLevel: 'warn',
  bail: 0,
  waitforTimeout: 15_000,
  // A criação da sessão inclui compilar e iniciar o WebDriverAgent ou o servidor do UiAutomator2.
  connectionRetryTimeout: 900_000,
  connectionRetryCount: 1,
  framework: 'mocha',
  // E2E_GREP (expressão regular) roda só os cenários afetados, por exemplo: E2E_GREP="voltar|retoma".
  mochaOpts: {
    ui: 'bdd',
    timeout: 300_000,
    ...(process.env.E2E_GREP ? { grep: new RegExp(process.env.E2E_GREP) } : {}),
  },
  reporters: ['spec'],
  services: [
    [
      'appium',
      {
        // Appium do próprio pacote: APPIUM_HOME é esta pasta, com os drivers fixados no package.json.
        args: { address: '127.0.0.1', port: 4723, relaxedSecurity: false, logTimestamp: true },
        logPath: ARTIFACTS_DIR,
      },
    ],
  ],
  port: 4723,

  onPrepare() {
    // Apaga só os artefatos de execuções anteriores; o log da API é do run-e2e.sh e está aberto.
    mkdirSync(ARTIFACTS_DIR, { recursive: true });
    for (const file of readdirSync(ARTIFACTS_DIR)) {
      if (/\.(png|xml)$/.test(file) || file === path.basename(APPIUM_LOG))
        rmSync(path.join(ARTIFACTS_DIR, file), { force: true });
    }
  },

  async afterTest(test, _context, { passed }) {
    if (passed) return;
    const name = `${test.parent} ${test.title}`.replace(/[^\w-]+/g, '_').slice(0, 120);
    mkdirSync(ARTIFACTS_DIR, { recursive: true });
    await browser.saveScreenshot(path.join(ARTIFACTS_DIR, `${name}.png`));
    writeFileSync(path.join(ARTIFACTS_DIR, `${name}.xml`), await browser.getPageSource());
  },

  onComplete(exitCode) {
    // Sem falhas, o log do Appium não é guardado.
    if (exitCode === 0) rmSync(APPIUM_LOG, { force: true });
  },
};
