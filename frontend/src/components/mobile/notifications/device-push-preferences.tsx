import { useCallback, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNotificationChannels } from '@/hooks/use-notification-channels';
import { usePageActive } from '@/hooks/use-page-active';
import { useResource } from '@/hooks/use-resource';
import { disableDevicePush, devicePushStatus, enableDevicePush } from '@/lib/notifications/device-push';

const descriptions = {
  enabled: 'Alerts are enabled on this device.',
  pending: 'Device alert setup is incomplete.',
  blocked: 'Allow notifications in your device settings to receive alerts.',
  unavailable: 'Could not check notification permission for this device.',
  disabled: 'Get a general alert when there’s an update. Open CareNexus to view it.',
};

export function DevicePushPreferences() {
  const { visible } = usePageActive();
  const device = useResource(devicePushStatus, [], {
    enabled: visible,
    errorMessage: 'Could not load device alert settings.',
  });
  const { channels, error: channelError, refetch: reloadChannels } = useNotificationChannels();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const reloadDevice = device.refetch;
  const change = useCallback(async (enable: boolean) => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await (enable ? enableDevicePush() : disableDevicePush());
    } catch (error) {
      setFailure(enable && error instanceof Error && /notification permission/i.test(error.message)
        ? error.message
        : 'Could not update device alerts. Please try again.');
    } finally {
      reloadDevice();
      setBusy(false);
    }
  }, [busy, reloadDevice]);

  const allowed = channels?.push.available && channels.push.provider === 'expo';
  const registered = device.data !== null && device.data !== 'disabled';
  const canEnable = allowed && (!registered || device.data === 'pending');
  if (!allowed && !registered && !channelError && !device.error) return null;
  return (
    <View style={styles.preference}>
      <Text style={styles.heading}>Device alerts</Text>
      <Text style={styles.description}>{descriptions[device.data ?? 'disabled']}</Text>
      <View style={styles.actions}>
        {!!canEnable && (
          <TouchableOpacity style={styles.button} accessibilityRole="button"
            accessibilityState={{ disabled: busy || device.loading }} disabled={busy || device.loading}
            onPress={() => void change(true)}
          >
            <Text style={styles.action}>{device.data === 'pending' ? 'Retry setup' : 'Enable alerts'}</Text>
          </TouchableOpacity>
        )}
        {registered && (
          <TouchableOpacity style={styles.button} accessibilityRole="button" accessibilityState={{ disabled: busy }}
            disabled={busy} onPress={() => void change(false)}
          >
            <Text style={styles.action}>Turn off alerts</Text>
          </TouchableOpacity>
        )}
      </View>
      {busy && <Text accessibilityLiveRegion="polite" style={styles.description}>Updating device alerts…</Text>}
      {(failure || device.error || channelError) && (
        <Text accessibilityRole="alert" style={styles.error}>{failure || device.error || channelError}</Text>
      )}
      {(device.data === 'unavailable' || device.error || channelError) && (
        <TouchableOpacity style={styles.button} accessibilityRole="button" onPress={() => {
          reloadDevice();
          reloadChannels();
        }}>
          <Text style={styles.action}>Check again</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  preference: { backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 16, paddingVertical: 12 },
  heading: { color: '#111827', fontSize: 15, fontWeight: '600' },
  description: { color: '#4B5563', fontSize: 13, marginTop: 4 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  button: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  action: { color: '#155E75', fontSize: 14, fontWeight: '700' },
  error: { color: '#991B1B', fontSize: 13 },
});
