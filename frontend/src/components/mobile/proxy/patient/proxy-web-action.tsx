import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { publicWebUrl } from '@/lib/nav/public-web';

const PATHS = {
  booking: 'section=appointments&mode=book',
  requests: 'section=access-requests',
  carePlans: 'section=care-plans',
} as const;

type WebActionProps = { label: string } & (
  | { destination: 'requests'; patientSystemId?: never }
  | { destination: 'booking' | 'carePlans'; patientSystemId: string }
);

export function ProxyWebAction({ destination, label, patientSystemId }: WebActionProps) {
  const [error, setError] = useState('');

  async function open() {
    setError('');
    try {
      const patient = destination === 'requests' ? '' : `&patient=${encodeURIComponent(patientSystemId)}`;
      const target = publicWebUrl(`/dashboard/proxy?${PATHS[destination]}${patient}`);
      if (!target) {
        setError('The web app link is unavailable. Open CareNexus in your browser.');
        return;
      }
      // The browser has its own session. The web app rechecks access to the requested patient.
      await Linking.openURL(target);
    } catch {
      setError('Could not open CareNexus in your browser. Please try again.');
    }
  }

  return (
    <View style={styles.container}>
      <Pressable accessibilityRole="link" style={styles.action} onPress={() => { void open(); }}>
        <Text style={styles.label}>{label}</Text>
      </Pressable>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 4, marginBottom: 10 },
  action: { alignItems: 'center', borderColor: '#7C3AED', borderRadius: 10, borderWidth: 1, justifyContent: 'center', minHeight: 44, padding: 10 },
  label: { color: '#6D28D9', fontSize: 14, fontWeight: '700', textAlign: 'center' },
  error: { color: '#B91C1C', fontSize: 13 },
});
