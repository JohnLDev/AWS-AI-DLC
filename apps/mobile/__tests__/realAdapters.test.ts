const mockStart = jest.fn();
const mockCamera = jest.fn();
const mockGetPerm = jest.fn();
const mockReqPerm = jest.fn();
const mockExpoToken = jest.fn();

jest.mock('@didit-protocol/sdk-react-native', () => ({
  startVerification: (...a: unknown[]) => mockStart(...a),
}));
jest.mock('expo-camera', () => ({
  Camera: { requestCameraPermissionsAsync: () => mockCamera() },
}));
jest.mock('expo-device', () => ({ isDevice: true }));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { eas: { projectId: 'proj-1' } } } },
}));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: () => mockGetPerm(),
  requestPermissionsAsync: () => mockReqPerm(),
  getExpoPushTokenAsync: (o: unknown) => mockExpoToken(o),
  addPushTokenListener: (l: () => void) => ({ remove: jest.fn(), l }),
  addNotificationResponseReceivedListener: (l: () => void) => ({ remove: jest.fn(), l }),
  setNotificationHandler: jest.fn(),
}));

import { ensurePushRegistration } from '../src/features/kyc/push';
import { outcomeFromSdkResult, realKycAdapters } from '../src/features/kyc/real-adapters';

describe('adapters reais do KYC (com os módulos nativos simulados)', () => {
  it('traduz o resultado do SDK', () => {
    expect(
      outcomeFromSdkResult({ type: 'completed', session: { sessionId: 's', status: 'Pending' as never } }),
    ).toEqual({
      kind: 'COMPLETED',
      sdkResult: 'Pending',
    });
    expect(outcomeFromSdkResult({ type: 'cancelled' })).toEqual({ kind: 'CANCELLED' });
    expect(
      outcomeFromSdkResult({ type: 'failed', error: { type: 'cameraAccessDenied', message: 'x' } }),
    ).toEqual({ kind: 'CAMERA_DENIED' });
    expect(outcomeFromSdkResult({ type: 'failed', error: { type: 'apiError', message: 'x' } })).toEqual({
      kind: 'ERROR',
    });
  });

  it('o SDK que lança erro vira ERROR', async () => {
    mockStart.mockResolvedValueOnce({ type: 'cancelled' });
    await expect(realKycAdapters.sdk.startVerification('tok')).resolves.toEqual({ kind: 'CANCELLED' });
    expect(mockStart).toHaveBeenCalledWith('tok', { languageCode: 'pt' });
    mockStart.mockRejectedValueOnce(new Error('native'));
    await expect(realKycAdapters.sdk.startVerification('tok')).resolves.toEqual({ kind: 'ERROR' });
  });

  it('câmera: concedida, negada e falha', async () => {
    mockCamera.mockResolvedValueOnce({ granted: true });
    await expect(realKycAdapters.camera.requestPermission()).resolves.toBe(true);
    mockCamera.mockResolvedValueOnce({ granted: false });
    await expect(realKycAdapters.camera.requestPermission()).resolves.toBe(false);
    mockCamera.mockRejectedValueOnce(new Error('x'));
    await expect(realKycAdapters.camera.requestPermission()).resolves.toBe(false);
  });

  it('push: permissões, projectId, token, ouvintes e primeiro plano', async () => {
    const push = realKycAdapters.push;
    expect(push.isPhysicalDevice()).toBe(true);
    expect(push.projectId()).toBe('proj-1');
    mockGetPerm.mockResolvedValueOnce({ status: 'undetermined' });
    await expect(push.getPermission()).resolves.toBe('undetermined');
    mockReqPerm.mockResolvedValueOnce({ status: 'granted' });
    await expect(push.requestPermission()).resolves.toBe('granted');
    mockGetPerm.mockResolvedValueOnce({ status: 'denied' });
    await expect(push.getPermission()).resolves.toBe('denied');
    mockExpoToken.mockResolvedValueOnce({ data: 'ExponentPushToken[abc]' });
    await expect(push.getExpoPushToken('proj-1')).resolves.toBe('ExponentPushToken[abc]');
    expect(mockExpoToken).toHaveBeenCalledWith({ projectId: 'proj-1' });
    expect(() => push.onTokenChanged(() => undefined)()).not.toThrow();
    expect(() => push.onNotificationOpened(() => undefined)()).not.toThrow();
    expect(() => push.configureForeground()).not.toThrow();
  });

  it('o registro completo do push passa pelo adapter real', async () => {
    mockGetPerm.mockResolvedValueOnce({ status: 'granted' });
    mockExpoToken.mockResolvedValueOnce({ data: 'ExponentPushToken[abc]' });
    const api = { registerPushToken: jest.fn().mockResolvedValue(undefined) };
    await expect(ensurePushRegistration(realKycAdapters.push, api, { askPermission: false })).resolves.toBe(
      true,
    );
    expect(api.registerPushToken).toHaveBeenCalledWith('ExponentPushToken[abc]', 'ios');
  });
});
