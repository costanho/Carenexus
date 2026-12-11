import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BG, type MessagesTheme } from '@/components/web/messages/ui';
import { NotificationList } from '@/components/web/notifications/notification-list';
import type { Role } from '@/lib/auth/auth.types';
import { nativeNotificationTarget } from '@/lib/nav/native-notification-target';
import { isDevicePushSupported } from '@/lib/notifications/device-push';
import { DevicePushPreferences } from './device-push-preferences';

/**
 * Notifications on a phone: the shared list (same copy and read rules as web), full screen.
 * A message opens its conversation. Other links open sections this role has on native.
 */
export function MobileNotificationsScreen({ theme, role, onOpenThread, onOpenSection }: {
  theme?:       MessagesTheme;
  role:         Role;
  onOpenThread: (threadId: number) => void;
  onOpenSection: (section: string, patientSystemId?: string) => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.wrap, { paddingTop: insets.top }]}>
      {isDevicePushSupported() && <DevicePushPreferences />}
      <NotificationList
        theme={theme}
        onOpenThread={onOpenThread}
        canNavigate={url => nativeNotificationTarget(url, role) !== null}
        onNavigate={url => {
          const target = nativeNotificationTarget(url, role);
          if (!target) return false;
          onOpenSection(target.section, target.patientSystemId);
          return true;
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: BG },
});
