import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useAction } from '@/hooks/use-action';
import { resendVerificationEmail } from '@/lib/auth/auth.service';

export function ResendVerificationEmail({ email, accent }: { email: string; accent: string }) {
  const request = useAction(resendVerificationEmail, {
    errorMessage: 'We could not send the request. Please try again.',
  });
  const [message, setMessage] = useState('');

  async function resend() {
    const result = await request.run(email);
    if (result.ok) setMessage(result.data);
  }

  return (
    <View style={styles.container}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Resend verification email"
        accessibilityState={{ busy: request.pending, disabled: request.pending }}
        disabled={request.pending}
        onPress={() => { void resend(); }}
        style={styles.button}
      >
        <Text style={[styles.link, { color: accent }]}>
          {request.pending ? 'Sending…' : 'Resend verification email'}
        </Text>
      </Pressable>
      {request.error ? (
        <Text accessibilityRole="alert" style={styles.error}>{request.error}</Text>
      ) : (
        message ? <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text> : null
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'flex-start', gap: 4 },
  button: { justifyContent: 'center', minHeight: 44 },
  link: { fontSize: 14, fontWeight: '700', textDecorationLine: 'underline' },
  error: { color: '#B91C1C', fontSize: 14 },
  message: { color: '#334155', fontSize: 14 },
});
