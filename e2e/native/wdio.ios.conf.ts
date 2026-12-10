import path from 'node:path';
import { BUILD_DIR, sharedConfig } from './wdio.shared.conf.ts';

export const IOS_BUNDLE_ID = 'br.com.luby.kyc';

/** Simulador iOS com o `.app` de Release assinado ad hoc (scripts/build-ios.sh). */
export const config: WebdriverIO.Config = {
  ...sharedConfig,
  capabilities: [
    {
      platformName: 'iOS',
      'appium:automationName': 'XCUITest',
      'appium:deviceName': process.env.IOS_DEVICE_NAME ?? 'iPhone 15',
      ...(process.env.IOS_UDID ? { 'appium:udid': process.env.IOS_UDID } : {}),
      ...(process.env.IOS_PLATFORM_VERSION
        ? { 'appium:platformVersion': process.env.IOS_PLATFORM_VERSION }
        : {}),
      'appium:app':
        process.env.IOS_APP_PATH ??
        path.join(BUILD_DIR, 'ios/Build/Products/Release-iphonesimulator/KYCOnboarding.app'),
      'appium:bundleId': IOS_BUNDLE_ID,
      'appium:noReset': true,
      // O simulador não tem câmera, mas a permissão é pedida: concedê-la evita o alerta do sistema nos cenários do KYC.
      'appium:permissions': JSON.stringify({ [IOS_BUNDLE_ID]: { camera: 'yes' } }),
      'appium:newCommandTimeout': 240,
      // O primeiro início do WebDriverAgent compila o projeto e pode levar alguns minutos.
      'appium:wdaLaunchTimeout': 480_000,
      'appium:wdaConnectionTimeout': 480_000,
      'appium:wdaStartupRetries': 2,
      'appium:wdaStartupRetryInterval': 20_000,
      // Na CI o simulador roda sem janela; localmente, o Appium não reinicia o simulador para mostrá-la.
      'appium:isHeadless': process.env.CI === 'true',
      'appium:connectHardwareKeyboard': false,
    },
  ],
};
