import type { ConfigContext, ExpoConfig } from 'expo/config';
import { withAndroidManifest, type ConfigPlugin } from 'expo/config-plugins';

/**
 * Build de teste do Appium (`E2E_BUILD=1`): o emulador Android fala com a API local em `http://10.0.2.2`.
 * O Android bloqueia HTTP sem TLS em Release, então só esse build libera o tráfego em texto claro.
 * Builds normais não mudam. No iOS, o `NSAllowsLocalNetworking` do Expo já permite `localhost`.
 */
const withE2eCleartext: ConfigPlugin = (config) =>
  withAndroidManifest(config, (mod) => {
    const application = mod.modResults.manifest.application?.[0];
    if (application) application.$['android:usesCleartextTraffic'] = 'true';
    return mod;
  });

export default ({ config }: ConfigContext): ExpoConfig => {
  const base = config as ExpoConfig;
  return process.env.E2E_BUILD === '1' ? withE2eCleartext(base) : base;
};
