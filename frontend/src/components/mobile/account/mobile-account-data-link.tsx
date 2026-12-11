import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Role } from '@/lib/auth/auth.types';
import { publicWebUrl } from '@/lib/nav/public-web';
import { accountDeletionHref } from '@/lib/nav/return-to';

export function MobileAccountDataLink({ role, accent = '#0F766E' }: { role: Role; accent?: string }) {
  const [error, setError] = useState('');

  async function open() {
    setError('');
    const url = publicWebUrl(accountDeletionHref(role));
    if (!url) {
      setError('The account page is unavailable. Open CareNexus in your browser to manage your account.');
      return;
    }
    try {
      await Linking.openURL(url);
    } catch {
      setError('Could not open CareNexus in your browser. Please try again.');
    }
  }

  return (
    <View style={styles.section}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Delete account or manage your data"
        accessibilityHint="Opens CareNexus in your browser"
        style={styles.link}
        onPress={() => { void open(); }}
      >
        <Ionicons name="shield-checkmark-outline" size={20} color={accent} accessible={false} />
        <View style={styles.content}>
          <Text style={[styles.label, { color: accent }]}>Delete account or manage your data</Text>
          <Text style={styles.description}>Open account settings in your browser.</Text>
        </View>
        <Ionicons name="open-outline" size={17} color={accent} accessible={false} />
      </Pressable>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { width: '100%', maxWidth: 540, alignSelf: 'center', gap: 4 },
  link: {
    flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, padding: 12,
    backgroundColor: '#FFFFFF', borderRadius: 10, borderWidth: 1, borderColor: '#E5E7EB',
  },
  content: { flex: 1, gap: 2 },
  label: { fontSize: 14, fontWeight: '700' },
  description: { fontSize: 12, color: '#4B5563' },
  error: { fontSize: 13, color: '#B91C1C' },
});
