import { hideKeyboard, resetApp } from '../helpers/app.ts';
import { newCpf } from '../helpers/data.ts';
import { fillPersonalData, openAccount } from '../helpers/flow.ts';

/** Captura de tela para a documentação: `npx wdio run wdio.ios.conf.ts --spec specs/screenshot.manual.ts`. */
describe('captura da tela de dados pessoais', () => {
  it('preenche e salva', async () => {
    await resetApp();
    await openAccount();
    await fillPersonalData(newCpf());
    await hideKeyboard();
    await browser.saveScreenshot(process.env.SCREENSHOT_PATH ?? 'artifacts/personal-data.png');
  });
});
