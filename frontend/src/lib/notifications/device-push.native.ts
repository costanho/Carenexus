import Constants, { ExecutionEnvironment } from 'expo-constants';
import { isDevice } from 'expo-device';
import type * as ExpoNotifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { api, BASE_URL } from '@/lib/auth/auth.interceptor';
import { getUser } from '@/lib/auth/auth.storage';
import { getNotificationChannels } from '@/lib/settings/api';
import type { DevicePushStatus } from './device-push';

const STORAGE_KEY = 'carenexus.push-device.v1';
const DEVICES = '/api/notifications/devices';
const UPDATES_CHANNEL = 'updates';
const TOKEN = /^(?:Exponent|Expo)PushToken\[[A-Za-z0-9_-]{1,490}\]$/;

interface Registration {
  account: string;
  token: string;
  confirmed: boolean;
}

// Serialize registration and logout cleanup on this app installation.
let pending: Promise<unknown> = Promise.resolve();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const next = pending.then(operation, operation);
  pending = next;
  return next;
}

function expoProjectId(): string | null {
  const supplied = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  return typeof supplied === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(supplied)
    ? supplied : null;
}

function usesSecureApi(): boolean {
  try {
    const url = new URL(BASE_URL);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

async function registration(account: string): Promise<Registration | null> {
  const raw = await SecureStore.getItemAsync(STORAGE_KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Registration> | null;
    if (value?.account === account && typeof value.token === 'string' && TOKEN.test(value.token)) {
      return { account, token: value.token, confirmed: value.confirmed === true };
    }
  } catch {
    // A malformed record cannot be used for a device request.
  }
  return null;
}

async function unregister(token: string): Promise<void> {
  await api.post(`${DEVICES}/unregister`, { token }, {
    timeout: 5_000,
    validateStatus: status => status === 204 || status === 404,
  });
}

export function isDevicePushSupported(): boolean {
  return (Platform.OS === 'ios' || Platform.OS === 'android') && isDevice
    && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient && expoProjectId() !== null && usesSecureApi();
}

export async function devicePushStatus(): Promise<DevicePushStatus> {
  const account = (await getUser())?.system_id;
  const current = account ? await registration(account) : null;
  if (!current) return 'disabled';
  if (!current.confirmed) return 'pending';
  if (!isDevicePushSupported()) return 'unavailable';

  try {
    const notifications = await import('expo-notifications');
    const permission = await notifications.getPermissionsAsync();
    if (!allowsNotifications(notifications, permission)) return 'blocked';
    if (Platform.OS === 'android') {
      const channel = await notifications.getNotificationChannelAsync(UPDATES_CHANNEL);
      if (channel?.importance === notifications.AndroidImportance.NONE) return 'blocked';
    }
    return 'enabled';
  } catch {
    // A permission check can fail even though the saved registration can still be removed.
    return 'unavailable';
  }
}

function allowsNotifications(notifications: typeof ExpoNotifications, status: ExpoNotifications.NotificationPermissionsStatus): boolean {
  return status.granted || status.ios?.status === notifications.IosAuthorizationStatus.PROVISIONAL;
}

async function getToken(notifications: typeof ExpoNotifications, projectId: string): Promise<string> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const token = await Promise.race([
      notifications.getExpoPushTokenAsync({ projectId }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Token request timed out')), 15_000);
      }),
    ]);
    if (TOKEN.test(token.data)) return token.data;
  } catch {
    // Keep provider errors and tokens out of the UI.
  } finally {
    clearTimeout(timeout);
  }
  throw new Error('Could not set up device alerts. Please try again.');
}

export function enableDevicePush(): Promise<void> {
  return serialize(async () => {
    const projectId = expoProjectId();
    if (!projectId || !isDevicePushSupported()) throw new Error('Device alerts are unavailable on this build.');
    const account = (await getUser())?.system_id;
    if (!account) throw new Error('Sign in again to enable device alerts.');

    const { push } = await getNotificationChannels();
    if (!push.available || push.provider !== 'expo') throw new Error('Device alerts are currently unavailable.');
    const notifications = await import('expo-notifications');
    const platform = Platform.OS === 'ios' ? 'IOS' : 'ANDROID';
    if (platform === 'ANDROID') {
      await notifications.setNotificationChannelAsync(UPDATES_CHANNEL, {
        name: 'CareNexus updates', importance: notifications.AndroidImportance.DEFAULT,
      });
    }
    let permission = await notifications.getPermissionsAsync();
    if (!allowsNotifications(notifications, permission) && permission.canAskAgain) {
      permission = await notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: false, allowSound: false },
      });
    }
    if (!allowsNotifications(notifications, permission)) throw new Error('Allow notification permission in your device settings to enable alerts.');

    const token = await getToken(notifications, projectId);
    if ((await getUser())?.system_id !== account) throw new Error('Sign in again to enable device alerts.');
    const previous = await registration(account);
    if (previous && previous.token !== token) await unregister(previous.token);
    await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify({ account, token, confirmed: false }));
    await api.post(DEVICES, { platform, token });
    await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify({ account, token, confirmed: true }));
  });
}

export function disableDevicePush(): Promise<void> {
  return serialize(async () => {
    if (!usesSecureApi()) return;
    const account = (await getUser())?.system_id;
    if (!account) return;
    const current = await registration(account);
    if (!current) return;
    await unregister(current.token);
    await SecureStore.deleteItemAsync(STORAGE_KEY);
  });
}
