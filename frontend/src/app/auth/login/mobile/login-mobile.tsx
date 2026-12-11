import { Ionicons } from '@expo/vector-icons';
import { zodResolver } from '@hookform/resolvers/zod';
import { type Href, Link, useIsFocused, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { type ActiveMfaChallenge, MfaRecoveryCodes, MfaSignIn } from '@/components/mobile/account/mfa-sign-in';
import { ResendVerificationEmail } from '@/components/mobile/account/resend-verification-email';
import { login, logout, signInFailure } from '@/lib/auth/auth.service';
import {
  FORGOT_PASSWORD_ROUTE, isAppRole, LEGAL_PRIVACY_ROUTE, LEGAL_TERMS_ROUTE, requiredAccountStep,
  ROLE_HOME, type Role, type SignedIn,
} from '@/lib/auth/auth.types';
import { type WebLoginFormData, type WebLoginFormInput, webLoginSchema } from '@/lib/validation/auth-schemas';

const TEAL   = '#0F766E';
const PURPLE = '#7C3AED';
const INDIGO = '#4F46E5';
const WHITE  = '#FFFFFF';
const TEXT   = '#111827';
const GRAY   = '#6B7280';
const BORDER = '#E5E7EB';
const BG     = '#F9FAFB';
const RED    = '#B91C1C';

type IoniconsName = React.ComponentProps<typeof Ionicons>['name'];

const roles: { key: Role; label: string; icon: IoniconsName; color: string; bg: string }[] = [
  { key: 'patient', label: 'Patient',       icon: 'person-outline',  color: TEAL,   bg: '#E6F4F1' },
  { key: 'doctor',  label: 'Doctor',        icon: 'medical-outline', color: INDIGO, bg: '#EEF2FF' },
  { key: 'proxy',   label: 'Proxy / Carer', icon: 'people-outline',  color: PURPLE, bg: '#F5F3FF' },
];

type SignInStep =
  | { kind: 'mfa'; challenge: ActiveMfaChallenge }
  | { kind: 'recovery-codes'; codes: string[]; session: SignedIn };

const DEFAULT_CHALLENGE_SECONDS = 300;

export default function LoginMobile() {
  const router = useRouter();
  const isFocused = useIsFocused();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const s  = (n: number) => Math.round(n * (width  / 390));
  const sh = (n: number) => Math.round(n * (height / 844));

  const [role, setRole]           = useState<Role>('patient');
  const [showPass, setShowPass]   = useState(false);
  const [authError, setAuthError] = useState('');
  const [verificationEmail, setVerificationEmail] = useState('');
  const [loading, setLoading]     = useState(false);
  const [step, setStep] = useState<SignInStep | null>(null);
  const busy = useRef(false);

  const active = roles.find(r => r.key === role)!;

  const { control, handleSubmit, resetField, setError, formState: { errors } } =
    useForm<WebLoginFormInput, unknown, WebLoginFormData>({
      resolver: zodResolver(webLoginSchema),
      defaultValues: { email: '', password: '' },
    });

  function openAccount(session: SignedIn) {
    router.replace((requiredAccountStep(session.flags) ?? ROLE_HOME[session.user.role]) as Href);
  }

  async function finishSignIn(session: SignedIn, codes: string[] = []) {
    const selectedRole = session.user.role;
    if (selectedRole !== role) {
      await logout();
      setStep(null);
      if (selectedRole === 'admin') {
        setAuthError('Administration is available on the web. Please sign in from a web browser.');
      } else if (isAppRole(selectedRole)) {
        const roleLabel = roles.find(choice => choice.key === selectedRole)?.label ?? selectedRole;
        setAuthError(`This account is registered as a ${roleLabel}. Please select the correct role.`);
      } else {
        setAuthError('This account cannot be used in the mobile app. Please contact support.');
      }
      return;
    }
    if (codes.length > 0) {
      setStep({ kind: 'recovery-codes', codes, session });
      return;
    }
    setStep(null);
    openAccount(session);
  }

  async function onSubmit(data: WebLoginFormData) {
    if (busy.current) return; // Return on the password field and the button share this handler.
    busy.current = true;
    setAuthError('');
    setVerificationEmail('');
    setLoading(true);
    try {
      const deviceType = Platform.OS === 'ios' ? 'iOS' : Platform.OS === 'android' ? 'Android' : undefined;
      const response = await login({ ...data, role, deviceType, deviceInfo: deviceType && `CareNexus on ${deviceType}` });
      if (response.challenge) {
        const { type, token, expiresInSeconds } = response.challenge;
        if ((type !== 'MFA' && type !== 'MFA_SETUP') || !token) {
          setAuthError('This account needs a sign-in step that this version of CareNexus does not support.');
          return;
        }
        const lifetime = Number.isFinite(expiresInSeconds) && expiresInSeconds > 0
          ? expiresInSeconds
          : DEFAULT_CHALLENGE_SECONDS;
        resetField('password');
        setStep({ kind: 'mfa', challenge: { type, token, expiresAt: Date.now() + lifetime * 1000 } });
        return;
      }
      if (!response.user) throw new Error('The sign-in response carried no user');
      resetField('password');
      await finishSignIn({ user: response.user, flags: response.flags ?? {} });
    } catch (err) {
      const failure = signInFailure(err);
      if (failure.kind === 'email-not-verified') setVerificationEmail(data.email);
      const fields = failure.kind === 'validation' ? failure.fieldErrors : undefined;
      if (fields?.email) setError('email', { type: 'server', message: fields.email });
      if (fields?.password) setError('password', { type: 'server', message: fields.password });
      if (!fields?.email && !fields?.password) setAuthError(failure.message);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }

  function submitCredentials() {
    void handleSubmit(onSubmit)();
  }

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Only while this screen is in front: it stays mounted under the dashboard after sign-up/sign-in */}
      {isFocused && <StatusBar style="light" />}
      {/* Branded header strip */}
      <View style={[styles.header, {
        backgroundColor: active.color,
        paddingTop: insets.top + sh(20),
        paddingBottom: sh(28),
        paddingHorizontal: s(24),
        gap: s(8),
      }]}>
        <View style={[styles.headerLogoRow, { gap: s(10) }]}>
          <View style={[styles.headerIconBg, { width: s(40), height: s(40), borderRadius: s(20) }]}>
            <Ionicons name="heart" size={s(20)} color={active.color} />
          </View>
          <Text style={[styles.headerLogoText, { fontSize: s(22) }]}>
            <Text style={{ color: WHITE }}>Care</Text>
            <Text style={{ color: 'rgba(255,255,255,0.75)' }}>Nexus</Text>
          </Text>
        </View>
        <Text style={[styles.headerTitle, { fontSize: s(26) }]} accessibilityRole="header">Welcome back</Text>
        <Text style={[styles.headerSub, { fontSize: s(13) }]}>Sign in to continue to your dashboard</Text>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, {
          padding: s(20),
          paddingBottom: insets.bottom + sh(32),
          gap: s(18),
        }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {step?.kind === 'mfa' && (
          <MfaSignIn
            challenge={step.challenge}
            accent={active.color}
            onSignedIn={finishSignIn}
            onBack={() => setStep(null)}
          />
        )}
        {step?.kind === 'recovery-codes' && (
          <MfaRecoveryCodes
            codes={step.codes}
            accent={active.color}
            onContinue={() => {
              setStep(null);
              openAccount(step.session);
            }}
          />
        )}
        {step === null && (
        <>
        {/* Role selector */}
        <View style={{ gap: s(8) }}>
          <Text style={[styles.label, { fontSize: s(13) }]}>I am a</Text>
          <View style={[styles.roleRow, { gap: s(10) }]} accessibilityRole="radiogroup" accessibilityLabel="I am a">
            {roles.map(r => {
              const on = role === r.key;
              return (
                <TouchableOpacity
                  key={r.key}
                  style={[
                    styles.roleBtn,
                    { gap: s(6), borderRadius: s(12), paddingVertical: s(12) },
                    on && { borderColor: r.color, backgroundColor: r.bg },
                  ]}
                  onPress={() => {
                    setRole(r.key);
                    setAuthError('');
                    setVerificationEmail('');
                  }}
                  disabled={loading}
                  activeOpacity={0.8}
                  accessibilityRole="radio"
                  accessibilityLabel={r.label}
                  accessibilityState={{ selected: on, checked: on, disabled: loading }}
                >
                  <Ionicons name={r.icon} size={s(22)} color={on ? r.color : GRAY} />
                  <Text style={[styles.roleLabel, { fontSize: s(11) }, on && { color: r.color, fontWeight: '700' }]}>
                    {r.label}
                  </Text>
                  {on && (
                    <View style={[styles.roleCheck, {
                      backgroundColor: r.color,
                      width: s(16), height: s(16), borderRadius: s(8),
                    }]}>
                      <Ionicons name="checkmark" size={s(9)} color={WHITE} />
                    </View>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Email */}
        <View style={{ gap: s(6) }}>
          <Text style={[styles.label, { fontSize: s(13) }]}>Email address</Text>
          <Controller
            control={control}
            name="email"
            render={({ field: { onChange, value } }) => (
              <View style={[
                styles.inputRow,
                { borderRadius: s(12), paddingHorizontal: s(14), paddingVertical: s(14) },
                !!errors.email && styles.inputRowError,
              ]}>
                <Ionicons name="mail-outline" size={s(18)} color={GRAY} style={{ marginRight: s(10) }} />
                <TextInput
                  style={[styles.input, { fontSize: s(14) }]}
                  accessibilityLabel="Email address"
                  placeholder="you@example.com"
                  placeholderTextColor={GRAY}
                  value={value}
                  onChangeText={value => {
                    onChange(value);
                    setVerificationEmail('');
                  }}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  textContentType="username"
                  autoComplete="email"
                  returnKeyType="next"
                />
              </View>
            )}
          />
          {!!errors.email && (
            <View style={[styles.fieldError, { gap: s(5) }]}>
              <Ionicons name="alert-circle-outline" size={s(13)} color={RED} />
              <Text style={[styles.fieldErrorText, { fontSize: s(11) }]}>{errors.email.message}</Text>
            </View>
          )}
        </View>

        {/* Password */}
        <View style={{ gap: s(6) }}>
          <View style={styles.fieldHeaderRow}>
            <Text style={[styles.label, { fontSize: s(13) }]}>Password</Text>
            <Link href={FORGOT_PASSWORD_ROUTE as Href} style={[styles.forgotText, { fontSize: s(12), color: active.color }]}>
              Forgot password?
            </Link>
          </View>
          <Controller
            control={control}
            name="password"
            render={({ field: { onChange, value } }) => (
              <View style={[
                styles.inputRow,
                { borderRadius: s(12), paddingHorizontal: s(14), paddingVertical: s(14) },
                !!errors.password && styles.inputRowError,
              ]}>
                <Ionicons name="lock-closed-outline" size={s(18)} color={GRAY} style={{ marginRight: s(10) }} />
                <TextInput
                  style={[styles.input, { fontSize: s(14) }]}
                  accessibilityLabel="Password"
                  placeholder="Enter your password"
                  placeholderTextColor={GRAY}
                  value={value}
                  onChangeText={onChange}
                  secureTextEntry={!showPass}
                  autoCapitalize="none"
                  autoCorrect={false}
                  textContentType="password"
                  autoComplete="current-password"
                  returnKeyType="go"
                  onSubmitEditing={submitCredentials}
                />
                <TouchableOpacity
                  onPress={() => setShowPass(v => !v)}
                  style={{ padding: s(4) }}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={showPass ? 'Hide password' : 'Show password'}
                >
                  <Ionicons name={showPass ? 'eye-off-outline' : 'eye-outline'} size={s(18)} color={GRAY} />
                </TouchableOpacity>
              </View>
            )}
          />
          {!!errors.password && (
            <View style={[styles.fieldError, { gap: s(5) }]}>
              <Ionicons name="alert-circle-outline" size={s(13)} color={RED} />
              <Text style={[styles.fieldErrorText, { fontSize: s(11) }]}>{errors.password.message}</Text>
            </View>
          )}
        </View>

        {/* Auth error */}
        {!!authError && (
          <View
            style={[styles.errorBox, { borderRadius: s(10), padding: s(12), gap: s(6), marginBottom: s(4) }]}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            <Ionicons name="alert-circle-outline" size={s(15)} color={RED} />
            <Text style={[styles.errorText, { fontSize: s(12) }]}>{authError}</Text>
          </View>
        )}
        {!!verificationEmail && (
          <ResendVerificationEmail key={verificationEmail} email={verificationEmail} accent={active.color} />
        )}

        {/* Sign In */}
        <TouchableOpacity
          style={[styles.signInBtn, {
            backgroundColor: active.color,
            borderRadius: s(12),
            paddingVertical: s(16),
            gap: s(8),
            opacity: loading ? 0.7 : 1,
          }]}
          onPress={submitCredentials}
          activeOpacity={0.85}
          disabled={loading}
          accessibilityRole="button"
          accessibilityLabel="Sign in"
          accessibilityState={{ disabled: loading, busy: loading }}
        >
          {loading
            ? <Text style={[styles.signInText, { fontSize: s(15) }]}>Signing in…</Text>
            : <>
                <Text style={[styles.signInText, { fontSize: s(15) }]}>Sign In</Text>
                <Ionicons name="arrow-forward-outline" size={s(18)} color={WHITE} />
              </>
          }
        </TouchableOpacity>

        {/* Divider */}
        <View style={[styles.dividerRow, { gap: s(12) }]}>
          <View style={styles.dividerLine} />
          <Text style={[styles.dividerText, { fontSize: s(12) }]}>or</Text>
          <View style={styles.dividerLine} />
        </View>

        {/* Create account */}
        <TouchableOpacity
          style={[styles.createBtn, { borderRadius: s(12), paddingVertical: s(14), gap: s(8) }]}
          activeOpacity={0.8}
          onPress={() => router.push('/auth/register/mobile/register-mobile')}
          accessibilityRole="link"
          accessibilityLabel="Create a new account"
        >
          <Ionicons name="person-add-outline" size={s(16)} color={active.color} />
          <Text style={[styles.createText, { fontSize: s(13), color: active.color }]}>Create a new account</Text>
        </TouchableOpacity>

        {/* Footer */}
        <View style={styles.footerRow}>
          <Link href={LEGAL_TERMS_ROUTE as Href} style={[styles.footerLink, { color: active.color }]}>
            Terms of Service
          </Link>
          <Link href={LEGAL_PRIVACY_ROUTE as Href} style={[styles.footerLink, { color: active.color }]}>
            Privacy Policy
          </Link>
        </View>
        </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: WHITE },

  header:        { overflow: 'hidden' },
  headerLogoRow: { flexDirection: 'row', alignItems: 'center' },
  headerIconBg:  { backgroundColor: WHITE, alignItems: 'center', justifyContent: 'center' },
  headerLogoText:{ fontWeight: '800' },
  headerTitle:   { fontWeight: '800', color: WHITE },
  headerSub:     { color: 'rgba(255,255,255,0.8)' },

  scroll:        { flex: 1, backgroundColor: WHITE },
  scrollContent: { flexGrow: 1 },

  label:          { fontWeight: '600', color: TEXT },
  fieldHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  forgotText:     { fontWeight: '500' },

  roleRow: { flexDirection: 'row' },
  roleBtn: {
    flex: 1, alignItems: 'center',
    borderWidth: 1.5, borderColor: BORDER,
    position: 'relative',
  },
  roleLabel: { color: GRAY, textAlign: 'center' },
  roleCheck: { position: 'absolute', top: -6, right: -6, alignItems: 'center', justifyContent: 'center' },

  inputRow:      { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: BORDER, backgroundColor: BG },
  inputRowError: { borderColor: RED },
  input:         { flex: 1, color: TEXT },

  fieldError:     { flexDirection: 'row', alignItems: 'center' },
  fieldErrorText: { color: RED },

  errorBox:  { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FEF2F2' },
  errorText: { color: RED, flex: 1 },

  signInBtn:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  signInText: { fontWeight: '700', color: WHITE },

  dividerRow:  { flexDirection: 'row', alignItems: 'center' },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: BORDER },
  dividerText: { color: GRAY },

  createBtn:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: BORDER },
  createText: { fontWeight: '600' },

  footerRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 16 },
  footerLink: { fontWeight: '600', textDecorationLine: 'underline' },
});
