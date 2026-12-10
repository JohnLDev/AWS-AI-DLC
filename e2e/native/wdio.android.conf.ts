import path from 'node:path';
import { BUILD_DIR, sharedConfig } from './wdio.shared.conf.ts';

export const ANDROID_PACKAGE = 'br.com.luby.kyc';

/** Emulador Android com o APK de Release (scripts/build-android.sh). */
export const config: WebdriverIO.Config = {
  ...sharedConfig,
  capabilities: [
    {
      platformName: 'Android',
      'appium:automationName': 'UiAutomator2',
      'appium:deviceName': process.env.ANDROID_DEVICE_NAME ?? 'Android Emulator',
      ...(process.env.ANDROID_UDID ? { 'appium:udid': process.env.ANDROID_UDID } : {}),
      'appium:app': process.env.ANDROID_APK_PATH ?? path.join(BUILD_DIR, 'android/app-release.apk'),
      'appium:appPackage': ANDROID_PACKAGE,
      'appium:appActivity': '.MainActivity',
      'appium:noReset': true,
      'appium:autoGrantPermissions': true,
      'appium:newCommandTimeout': 240,
      'appium:uiautomator2ServerLaunchTimeout': 240_000,
      'appium:adbExecTimeout': 120_000,
    },
  ],
};
