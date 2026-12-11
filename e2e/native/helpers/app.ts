/**
 * Ações sobre o app nativo. Seletores pelo `testID` do React Native: accessibility id (`~`) no iOS e
 * `resource-id` no Android. Toda espera é explícita; não há `sleep` fixo.
 */

export const APP_ID = 'br.com.luby.kyc';
const DEFAULT_TIMEOUT = 20_000;

export function selector(testID: string): string {
  return driver.isIOS ? `~${testID}` : `android=new UiSelector().resourceId("${testID}")`;
}

export async function find(testID: string, timeout = DEFAULT_TIMEOUT) {
  const element = $(selector(testID));
  await element.waitForExist({ timeout, timeoutMsg: `elemento ${testID} não apareceu em ${timeout} ms` });
  return element;
}

export async function waitForScreen(screen: string, timeout = DEFAULT_TIMEOUT) {
  await find(`${screen}-screen`, timeout);
}

/** Com `waitMs`, espera esse tempo pelo elemento (útil logo depois de reabrir o app, que carrega a sessão antes de desenhar a tela). */
export async function exists(testID: string, waitMs = 0): Promise<boolean> {
  const element = $(selector(testID));
  if (waitMs > 0) {
    return element
      .waitForExist({ timeout: waitMs })
      .then(() => true)
      .catch(() => false);
  }
  return element.isExisting();
}

/** Esconde o teclado tocando fora dos campos (a tela usa `keyboardShouldPersistTaps="handled"`). */
export async function hideKeyboard() {
  if (!(await driver.isKeyboardShown())) return;
  if (driver.isAndroid) {
    await driver.hideKeyboard();
    return;
  }
  // O teclado numérico do iOS não tem tecla para fechar. Um texto comum (rótulo ou título) não trata toques,
  // então tocar nele faz a ScrollView fechar o teclado. Escolhe um texto visível acima do teclado.
  const keyboard = await $('-ios class chain:**/XCUIElementTypeKeyboard').getLocation();
  const texts = await $$(
    '-ios predicate string:type == "XCUIElementTypeStaticText" AND visible == 1',
  ).getElements();
  for (const text of texts) {
    const { y } = await text.getLocation();
    if (y > 60 && y < keyboard.y - 40) {
      await text.click();
      break;
    }
  }
  await browser
    .waitUntil(async () => !(await driver.isKeyboardShown()), { timeout: 5_000 })
    .catch(async () => {
      await driver.hideKeyboard();
    });
}

/**
 * Rola a tela até o elemento ficar visível. No Android, o UiAutomator só lista os elementos que aparecem na tela,
 * então um campo abaixo da dobra ainda não existe na árvore: a busca e a rolagem andam juntas.
 */
export async function scrollTo(testID: string, maxSwipes = 8) {
  const element = $(selector(testID));
  // Dá um tempo curto para a tela terminar de montar antes de começar a rolar.
  await element.waitForExist({ timeout: 3_000 }).catch(() => undefined);
  for (let i = 0; i < maxSwipes; i += 1) {
    if ((await element.isExisting()) && (await element.isDisplayed())) return element;
    await hideKeyboard();
    const { width, height } = await driver.getWindowSize();
    // No Android, a rolagem no meio da tela cai nas caixas de texto internas (termos e política). A margem lateral
    // da tela pertence só à rolagem externa.
    const x = driver.isAndroid ? Math.round(width * 0.05) : Math.round(width / 2);
    await driver
      .action('pointer', { parameters: { pointerType: 'touch' } })
      .move({ x, y: Math.round(height * 0.7) })
      .down()
      .move({ x, y: Math.round(height * 0.3), duration: 300 })
      .up()
      .perform();
  }
  await element.waitForExist({
    timeout: DEFAULT_TIMEOUT,
    timeoutMsg: `elemento ${testID} não apareceu em ${DEFAULT_TIMEOUT} ms`,
  });
  return element;
}
export async function tap(testID: string) {
  await hideKeyboard();
  const element = await scrollTo(testID);
  await element.waitForEnabled({ timeout: DEFAULT_TIMEOUT, timeoutMsg: `${testID} continuou desabilitado` });
  await element.click();
}

export async function typeInto(testID: string, text: string) {
  const element = await scrollTo(testID);
  await element.click();
  await element.clearValue();
  await element.setValue(text);
}

export async function valueOf(testID: string): Promise<string> {
  const element = await find(testID);
  return driver.isIOS ? String(await element.getAttribute('value')) : element.getText();
}

export async function textOf(testID: string): Promise<string> {
  const element = await find(testID);
  return driver.isIOS ? String(await element.getAttribute('label')) : element.getText();
}

export async function isEnabled(testID: string): Promise<boolean> {
  return (await scrollTo(testID)).isEnabled();
}

/** Fecha e abre o app de novo, sem apagar os dados (Keychain ou Keystore continuam). */
export async function reopenApp() {
  await driver.terminateApp(APP_ID);
  await driver.activateApp(APP_ID);
}

/**
 * Começa do zero: apaga os dados do app. No Android, `pm clear` apaga também as chaves do Keystore.
 * No iOS, os itens do Keychain sobrevivem à reinstalação, então o simulador tem o Keychain limpo.
 */
export async function resetApp() {
  await driver.terminateApp(APP_ID);
  if (driver.isAndroid) {
    await driver.execute('mobile: clearApp', { appId: APP_ID });
    // Limpar os dados revoga as permissões. A câmera é concedida de novo, como no iOS (wdio.ios.conf.ts).
    await driver.execute('mobile: changePermissions', {
      action: 'grant',
      appPackage: APP_ID,
      permissions: ['android.permission.CAMERA'],
    });
  } else {
    await driver.execute('mobile: clearKeychains');
  }
  await driver.activateApp(APP_ID);
  await waitForScreen('welcome', 60_000);
}

/** U1-NFR-USA-01: todo botão e campo visível na tela tem rótulo de acessibilidade. */
export async function unlabeledElements(): Promise<string[]> {
  const xpath = driver.isIOS
    ? '//*[(self::XCUIElementTypeButton or self::XCUIElementTypeTextField or self::XCUIElementTypeSecureTextField) and (not(@label) or @label="")]'
    : '//*[(@clickable="true" or self::android.widget.EditText) and (not(@content-desc) or @content-desc="")]';
  const elements = await $$(xpath).getElements();
  const ids: string[] = [];
  for (const element of elements) {
    ids.push(String(await element.getAttribute(driver.isIOS ? 'name' : 'resource-id')));
  }
  return ids;
}
