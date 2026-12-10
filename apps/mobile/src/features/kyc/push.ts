import type { KycApi } from './api';
import type { PushSystem } from './adapters';

/**
 * R-PSH-01 a 03 e R-APP-06. Pede a permissão (se `askPermission` e ainda não foi decidida), obtém o token do Expo
 * e o registra. Qualquer falha é silenciosa para a pessoa e devolve `false`: simulador, falta do `projectId`,
 * permissão negada ou rede.
 */
export async function ensurePushRegistration(
  system: PushSystem,
  api: Pick<KycApi, 'registerPushToken'>,
  options: { askPermission: boolean },
): Promise<boolean> {
  try {
    if (!system.isPhysicalDevice()) return false;
    let permission = await system.getPermission();
    if (permission === 'undetermined' && options.askPermission) permission = await system.requestPermission();
    if (permission !== 'granted') return false;
    const projectId = system.projectId();
    if (!projectId) return false;
    const token = await system.getExpoPushToken(projectId);
    await api.registerPushToken(token, system.platform);
    return true;
  } catch {
    return false;
  }
}
