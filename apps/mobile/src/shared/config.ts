import { Platform } from 'react-native';

/**
 * Endereço da API. Em build, `EXPO_PUBLIC_API_URL` é embutido pelo Expo. Sem ele, o app usa a API local:
 * `10.0.2.2` é o computador visto do emulador Android; o simulador iOS usa `localhost`.
 */
export function apiBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_URL;
  if (configured) return configured.replace(/\/+$/, '');
  return Platform.OS === 'android' ? 'http://10.0.2.2:3000' : 'http://localhost:3000';
}
