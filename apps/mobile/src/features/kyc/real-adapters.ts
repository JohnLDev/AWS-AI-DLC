import { startVerification, type VerificationResult } from '@didit-protocol/sdk-react-native';
import { Camera } from 'expo-camera';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Linking, Platform } from 'react-native';
import type {
  CameraAdapter,
  KycAdapters,
  PermissionState,
  PushSystem,
  SdkAdapter,
  SdkOutcome,
} from './adapters';

/** Tradução do resultado do SDK. O NFC fica desligado pelo plugin (`iosVariant` e `androidVariant` = `core`, R-APP-01). */
export function outcomeFromSdkResult(result: VerificationResult): SdkOutcome {
  switch (result.type) {
    case 'completed':
      return { kind: 'COMPLETED', sdkResult: String(result.session.status) };
    case 'cancelled':
      return { kind: 'CANCELLED' };
    case 'failed':
      return result.error.type === 'cameraAccessDenied' ? { kind: 'CAMERA_DENIED' } : { kind: 'ERROR' };
  }
}

const sdk: SdkAdapter = {
  async startVerification(sessionToken) {
    try {
      return outcomeFromSdkResult(await startVerification(sessionToken, { languageCode: 'pt' }));
    } catch {
      return { kind: 'ERROR' };
    }
  },
};

const camera: CameraAdapter = {
  async requestPermission() {
    try {
      return (await Camera.requestCameraPermissionsAsync()).granted;
    } catch {
      return false;
    }
  },
};

const toState = (status: string): PermissionState =>
  status === 'granted' ? 'granted' : status === 'undetermined' ? 'undetermined' : 'denied';

const push: PushSystem = {
  platform: Platform.OS === 'android' ? 'android' : 'ios',
  isPhysicalDevice: () => Device.isDevice,
  projectId: () => {
    const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
    return extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  },
  getPermission: async () => toState((await Notifications.getPermissionsAsync()).status),
  requestPermission: async () => toState((await Notifications.requestPermissionsAsync()).status),
  getExpoPushToken: async (projectId) => (await Notifications.getExpoPushTokenAsync({ projectId })).data,
  onTokenChanged: (listener) => {
    const subscription = Notifications.addPushTokenListener(() => listener());
    return () => subscription.remove();
  },
  onNotificationOpened: (listener) => {
    const subscription = Notifications.addNotificationResponseReceivedListener(() => listener());
    return () => subscription.remove();
  },
  configureForeground: () => {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: false,
        shouldShowList: false,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    });
  },
};

export const realKycAdapters: KycAdapters = {
  sdk,
  camera,
  push,
  settings: { openSettings: () => Linking.openSettings() },
};
