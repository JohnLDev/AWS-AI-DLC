import type { PushPlatformName } from './api';

/** Resultado do SDK de verificação. O status que o SDK mostra nunca decide nada (R-STS-05). */
export type SdkOutcome =
  | { kind: 'COMPLETED'; sdkResult?: string }
  | { kind: 'CANCELLED' }
  | { kind: 'CAMERA_DENIED' }
  | { kind: 'ERROR' };

export interface SdkAdapter {
  startVerification(sessionToken: string): Promise<SdkOutcome>;
}

export type PermissionState = 'granted' | 'denied' | 'undetermined';

export interface CameraAdapter {
  /** Pede a permissão de câmera e devolve se foi concedida. */
  requestPermission(): Promise<boolean>;
}

/** Pontos de contato do push com o sistema. A implementação real usa `expo-notifications` e `expo-device`. */
export interface PushSystem {
  platform: PushPlatformName;
  isPhysicalDevice(): boolean;
  projectId(): string | undefined;
  getPermission(): Promise<PermissionState>;
  requestPermission(): Promise<PermissionState>;
  getExpoPushToken(projectId: string): Promise<string>;
  /** Troca do token do sistema (R-PSH-03). Devolve o cancelamento. */
  onTokenChanged(listener: () => void): () => void;
  /** Toque na notificação. Devolve o cancelamento. */
  onNotificationOpened(listener: () => void): () => void;
  /** Com o app aberto, o push não mostra alerta (frontend-components.md). */
  configureForeground(): void;
}

export interface SettingsAdapter {
  openSettings(): Promise<void>;
}

export interface KycAdapters {
  sdk: SdkAdapter;
  camera: CameraAdapter;
  push: PushSystem;
  settings: SettingsAdapter;
}
