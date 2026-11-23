import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useResource } from '@/hooks/use-resource';
import { completeMfaLogin, completeMfaSetup, signInFailure } from '@/lib/auth/auth.service';
import type { LoginChallenge, SignedIn } from '@/lib/auth/auth.types';
import { challengeSecondsLeft, formatCountdown, formatMfaSecret, startMfaSetup } from '@/lib/auth/mfa-api';
import { mfaCodeSchema, parseCode, recoveryCodeSchema } from '@/lib/validation/auth-schemas';

export type ActiveMfaChallenge = Pick<LoginChallenge, 'type' | 'token'> & { expiresAt: number };

type MfaSignInProps = {
  challenge: ActiveMfaChallenge;
  accent: string;
  onSignedIn: (session: SignedIn, recoveryCodes?: string[]) => Promise<void>;
  onBack: () => void;
};

export function MfaSignIn({ challenge, accent, onSignedIn, onBack }: MfaSignInProps) {
  const enrollment = challenge.type === 'MFA_SETUP';
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(() => challengeSecondsLeft(challenge.expiresAt));
  const [expiredByServer, setExpiredByServer] = useState(false);
  const busy = useRef(false);
  const expired = expiredByServer || secondsLeft === 0;
  const setup = useResource(() => startMfaSetup(challenge.token), [challenge.token], {
    enabled: enrollment && !expired,
    errorMessage: 'We could not prepare two-factor authentication.',
  });

  useEffect(() => {
    if (expired) return;
    const timer = setInterval(() => setSecondsLeft(challengeSecondsLeft(challenge.expiresAt)), 1000);
    return () => clearInterval(timer);
  }, [challenge.expiresAt, expired]);

  async function submit() {
    if (busy.current || expired || challengeSecondsLeft(challenge.expiresAt) === 0) return;
    const parsed = parseCode(recovery ? recoveryCodeSchema : mfaCodeSchema, code);
    if (!parsed.ok) {
      setMessage(parsed.message);
      return;
    }

    busy.current = true;
    setPending(true);
    setMessage('');
    try {
      if (enrollment) {
        const result = await completeMfaSetup(challenge.token, parsed.value);
        await onSignedIn(result.session, result.recoveryCodes);
      } else {
        const credential = recovery ? { recoveryCode: parsed.value } : { code: parsed.value };
        await onSignedIn(await completeMfaLogin(challenge.token, credential));
      }
    } catch (error) {
      const failure = signInFailure(error);
      if (failure.kind === 'challenge-invalid') setExpiredByServer(true);
      if (failure.kind === 'code-invalid') setCode('');
      if (enrollment && failure.status === 409) setup.refetch();
      setMessage(failure.message);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  function switchCredential() {
    setRecovery(value => !value);
    setCode('');
    setMessage('');
  }

  const label = recovery ? 'Recovery code' : 'Authentication code';
  return (
    <View style={styles.stack}>
      <Text accessibilityRole="header" style={styles.heading}>
        {enrollment ? 'Set up two-factor authentication' : 'Two-factor authentication'}
      </Text>
      {expired ? (
        <Text accessibilityRole="alert" style={styles.error}>
          This sign-in step has expired or can no longer be used. Sign in again to continue.
        </Text>
      ) : (
        <>
          {enrollment && setup.loading && (
            <View style={styles.row}>
              <ActivityIndicator color={accent} />
              <Text style={styles.body}>Preparing two-factor setup…</Text>
            </View>
          )}
          {enrollment && setup.error && (
            <>
              <Text accessibilityRole="alert" style={styles.error}>{setup.error}</Text>
              <Action label="Retry setup" onPress={setup.refetch} accent={accent} secondary />
            </>
          )}
          {enrollment && setup.data && (
            <>
              <Text style={styles.body}>
                Add a new time-based entry for CareNexus in your authenticator app. Use the setup key below.
              </Text>
              <Text style={styles.label}>Setup key</Text>
              <Text selectable style={styles.key}>{formatMfaSecret(setup.data.secret)}</Text>
            </>
          )}
          {(!enrollment || (setup.data && !setup.refreshing)) && (
            <>
              <Text style={styles.label}>{label}</Text>
              <TextInput
                accessibilityLabel={label}
                value={code}
                onChangeText={value => { setCode(value); setMessage(''); }}
                autoCapitalize={recovery ? 'characters' : 'none'}
                autoCorrect={false}
                autoComplete={recovery ? 'off' : 'one-time-code'}
                keyboardType={recovery ? 'default' : 'number-pad'}
                placeholder={recovery ? 'ABCDE-FGHJK' : '6-digit code'}
                placeholderTextColor="#64748B"
                returnKeyType="go"
                maxLength={recovery ? 32 : 12}
                editable={!pending}
                onSubmitEditing={() => { void submit(); }}
                style={styles.input}
              />
              {!!message && <Text accessibilityRole="alert" style={styles.error}>{message}</Text>}
              <Action
                label={enrollment ? 'Turn on and sign in' : 'Verify and sign in'}
                accent={accent}
                pending={pending}
                onPress={() => { void submit(); }}
              />
            </>
          )}
          {!enrollment && (
            <Action
              label={recovery ? 'Use an authentication code' : 'Use a recovery code'}
              onPress={switchCredential}
              accent={accent}
              disabled={pending}
              secondary
            />
          )}
          <Text style={styles.body}>Time left {formatCountdown(secondsLeft)}</Text>
        </>
      )}
      <Action label="Back to sign in" onPress={onBack} accent={accent} disabled={pending} secondary />
    </View>
  );
}

export function MfaRecoveryCodes({ codes, accent, onContinue }: {
  codes: string[];
  accent: string;
  onContinue: () => void;
}) {
  return (
    <View style={styles.stack}>
      <Text accessibilityRole="header" style={styles.heading}>Save your recovery codes</Text>
      <Text style={styles.body}>
        Keep these codes somewhere safe. Each code can be used once if you cannot use your authenticator app.
      </Text>
      <Text selectable style={styles.key}>{codes.join('\n')}</Text>
      <Action label="Continue" onPress={onContinue} accent={accent} />
    </View>
  );
}

function Action({ label, accent, onPress, disabled = false, pending = false, secondary = false }: {
  label: string;
  accent: string;
  onPress: () => void;
  disabled?: boolean;
  pending?: boolean;
  secondary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || pending, busy: pending }}
      disabled={disabled || pending}
      onPress={onPress}
      style={[
        styles.action,
        !secondary && { backgroundColor: accent },
        (disabled || pending) && styles.disabled,
      ]}
    >
      <Text style={[styles.actionText, { color: secondary ? accent : '#FFFFFF' }]}>
        {pending ? 'Verifying…' : label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heading: { color: '#111827', fontSize: 24, fontWeight: '700' },
  body: { color: '#334155', fontSize: 14, lineHeight: 21 },
  label: { color: '#111827', fontSize: 14, fontWeight: '700' },
  key: { backgroundColor: '#F1F5F9', color: '#111827', fontFamily: 'monospace', fontSize: 16, lineHeight: 24, padding: 12 },
  input: { borderColor: '#64748B', borderRadius: 10, borderWidth: 1, color: '#111827', fontSize: 16, padding: 12 },
  action: { alignItems: 'center', borderRadius: 10, justifyContent: 'center', minHeight: 48, padding: 12 },
  actionText: { fontSize: 15, fontWeight: '700', textAlign: 'center' },
  disabled: { opacity: 0.65 },
  error: { color: '#B91C1C', fontSize: 14 },
});
