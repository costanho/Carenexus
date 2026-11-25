export type DevicePushStatus = 'disabled' | 'pending' | 'enabled' | 'blocked' | 'unavailable';

// Platform fallback. The native module owns all permission and registration operations.
export function isDevicePushSupported(): boolean { return false; }
export async function devicePushStatus(): Promise<DevicePushStatus> { return 'disabled'; }
export async function enableDevicePush(): Promise<void> {}
export async function disableDevicePush(): Promise<void> {}
