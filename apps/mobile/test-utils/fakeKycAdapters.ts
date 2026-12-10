import type { KycAdapters, PermissionState, SdkOutcome } from '../src/features/kyc/adapters';

/** Adapters nativos falsos: o teste escolhe o resultado do SDK, da câmera e do push, e confere as chamadas. */
export function fakeKycAdapters(
  initial: {
    sdk?: SdkOutcome;
    camera?: boolean;
    permission?: PermissionState;
    askResult?: PermissionState;
    physicalDevice?: boolean;
    projectId?: string | undefined;
  } = {},
) {
  const state = {
    sdk: initial.sdk ?? ({ kind: 'COMPLETED', sdkResult: 'Pending' } as SdkOutcome),
    camera: initial.camera ?? true,
    permission: initial.permission ?? ('undetermined' as PermissionState),
    askResult: initial.askResult ?? ('granted' as PermissionState),
    physicalDevice: initial.physicalDevice ?? true,
    projectId: 'projectId' in initial ? initial.projectId : 'project-1',
    tokenError: null as Error | null,
    token: 'ExponentPushToken[fakefakefakefake1]',
  };
  const listeners = { token: [] as (() => void)[], opened: [] as (() => void)[] };
  const calls = {
    startVerification: jest.fn(),
    requestCamera: jest.fn(),
    requestPush: jest.fn(),
    openSettings: jest.fn(),
    foreground: jest.fn(),
  };
  const adapters: KycAdapters = {
    sdk: {
      startVerification: async (token) => {
        calls.startVerification(token);
        return state.sdk;
      },
    },
    camera: {
      requestPermission: async () => {
        calls.requestCamera();
        return state.camera;
      },
    },
    push: {
      platform: 'ios',
      isPhysicalDevice: () => state.physicalDevice,
      projectId: () => state.projectId,
      getPermission: async () => state.permission,
      requestPermission: async () => {
        calls.requestPush();
        state.permission = state.askResult;
        return state.askResult;
      },
      getExpoPushToken: async () => {
        if (state.tokenError) throw state.tokenError;
        return state.token;
      },
      onTokenChanged: (listener) => {
        listeners.token.push(listener);
        return () => {
          listeners.token = listeners.token.filter((l) => l !== listener);
        };
      },
      onNotificationOpened: (listener) => {
        listeners.opened.push(listener);
        return () => {
          listeners.opened = listeners.opened.filter((l) => l !== listener);
        };
      },
      configureForeground: calls.foreground,
    },
    settings: {
      openSettings: async () => {
        calls.openSettings();
      },
    },
  };
  return {
    adapters,
    state,
    calls,
    /** Simula o sistema trocando o token de push. */
    emitTokenChanged: () => listeners.token.forEach((l) => l()),
    /** Simula a pessoa tocando na notificação. */
    emitNotificationOpened: () => listeners.opened.forEach((l) => l()),
  };
}

export type FakeKycAdapters = ReturnType<typeof fakeKycAdapters>;
