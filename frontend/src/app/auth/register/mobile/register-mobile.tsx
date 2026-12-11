import { Ionicons } from '@expo/vector-icons';
import { zodResolver } from '@hookform/resolvers/zod';
import { type Href, Link, useIsFocused, useRouter } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Controller, type Resolver, useForm } from 'react-hook-form';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { ResendVerificationEmail } from '@/components/mobile/account/resend-verification-email';
import { PhoneInput } from '@/components/shared/phone-input';
import { useResource } from '@/hooks/use-resource';
import { applyFieldErrors } from '@/lib/api/form-errors';
import { getCurrentLegal, register, registerFailure } from '@/lib/auth/auth.service';
import {
  isAuthSession, LEGAL_PRIVACY_ROUTE, LEGAL_TERMS_ROUTE, requiredAccountStep, ROLE_HOME,
} from '@/lib/auth/auth.types';
import { REGISTER_LIMITS, webRegisterSchemaFor } from '@/lib/validation/register/register.schema';
import {
  COLORS, REGISTER_ROLES, type IoniconsName, type Role, type WebRegisterFormData, type WebRegisterFormInput,
} from '@/lib/validation/register/register.types';
import { getPasswordStrength } from '@/lib/validation/register/register.validators';

const { WHITE, TEXT, GRAY, BORDER, BG, RED } = COLORS;
const LOGIN_ROUTE = '/auth/login/mobile/login-mobile';
const CLINICIAN_FIELDS = ['licenseNo', 'specialization', 'licensingBody', 'licenseCountry'] as const;
const SERVER_FIELDS = ['firstName', 'lastName', 'email', 'phone', 'password', ...CLINICIAN_FIELDS] as const;
const LEGAL_LOAD_ERROR = 'We could not load the current Terms of Service and Privacy Policy.';

type Scale = (n: number) => number;

// Module scope: declared inside the screen, every keystroke made a new component type, remounted the
// TextInput and closed the keyboard after each character.
function Field({
  s, label, icon, placeholder, value, onChangeText,
  keyboardType = 'default', secureTextEntry = false,
  rightEl, error, textContentType, autoComplete, autoCapitalize, maxLength,
}: {
  s: Scale;
  label: string; icon: IoniconsName; placeholder: string;
  value: string; onChangeText: (v: string) => void;
  keyboardType?: TextInputProps['keyboardType']; secureTextEntry?: boolean;
  rightEl?: React.ReactNode; error?: string;
  textContentType?: TextInputProps['textContentType'];
  autoComplete?: TextInputProps['autoComplete'];
  autoCapitalize?: TextInputProps['autoCapitalize'];
  maxLength?: number;
}) {
  return (
    <View style={{ marginBottom: s(12) }}>
      <Text style={[styles.label, { fontSize: s(12), marginBottom: s(6) }]}>{label}</Text>
      <View style={[styles.inputRow, {
        borderRadius: s(10), paddingHorizontal: s(12), paddingVertical: s(12),
        borderColor: error ? RED : BORDER,
      }]}>
        <Ionicons name={icon} size={s(16)} color={GRAY} style={{ marginRight: s(8) }} />
        <TextInput
          style={[styles.input, { fontSize: s(13) }]}
          accessibilityLabel={label}
          placeholder={placeholder}
          placeholderTextColor={GRAY}
          value={value}
          onChangeText={onChangeText}
          keyboardType={keyboardType}
          secureTextEntry={secureTextEntry}
          autoCapitalize={autoCapitalize ?? (secureTextEntry || keyboardType === 'email-address' ? 'none' : 'words')}
          autoCorrect={false}
          maxLength={maxLength}
          textContentType={textContentType}
          autoComplete={autoComplete}
        />
        {rightEl}
      </View>
      {!!error && (
        <View style={[styles.fieldError, { gap: s(4), marginTop: s(4) }]}>
          <Ionicons name="alert-circle-outline" size={s(12)} color={RED} />
          <Text style={[styles.fieldErrorText, { fontSize: s(11) }]}>{error}</Text>
        </View>
      )}
    </View>
  );
}

export default function RegisterMobile() {
  const router = useRouter();
  const isFocused = useIsFocused();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const s  = (n: number) => Math.round(n * (width  / 390));
  const sh = (n: number) => Math.round(n * (height / 844));

  const [role, setRole]         = useState<Role>('patient');
  const [showPass, setShowPass] = useState(false);
  const [showConf, setShowConf] = useState(false);
  const [authError, setAuthError] = useState('');
  const [loading, setLoading]     = useState(false);
  const [createdEmail, setCreatedEmail] = useState('');
  const busy = useRef(false);

  const active = REGISTER_ROLES.find(r => r.key === role)!;
  const legal = useResource(getCurrentLegal, [], { errorMessage: LEGAL_LOAD_ERROR });
  const resolver = useMemo(
    () => zodResolver(webRegisterSchemaFor(role)) as Resolver<WebRegisterFormInput, unknown, WebRegisterFormData>,
    [role],
  );

  const { control, handleSubmit, watch, reset, resetField, setError, clearErrors, formState: { errors } } =
    useForm<WebRegisterFormInput, unknown, WebRegisterFormData>({
      resolver,
      defaultValues: {
        firstName: '', lastName: '', email: '',
        phone: '', password: '', confirmPassword: '',
        licenseNo: '', specialization: '', licensingBody: '', licenseCountry: '',
      },
    });

  const passwordValue = watch('password');
  const agreedValue   = watch('agreed');
  const strength      = getPasswordStrength(passwordValue);

  async function onSubmit(data: WebRegisterFormData) {
    if (busy.current || !legal.data) return;
    busy.current = true;
    setAuthError('');
    setLoading(true);
    try {
      const res = await register({
        firstName: data.firstName,
        lastName:  data.lastName,
        email:     data.email,
        phone:     data.phone,
        password:  data.password,
        role,
        licenseNo:      data.licenseNo,
        specialization: data.specialization,
        licensingBody:  data.licensingBody,
        licenseCountry: data.licenseCountry,
        acceptedTermsVersion:   legal.data.terms.version,
        acceptedPrivacyVersion: legal.data.privacy.version,
      });
      if (isAuthSession(res)) {
        router.replace((requiredAccountStep(res.flags) ?? ROLE_HOME[res.user.role]) as Href);
        return;
      }
      reset();
      setCreatedEmail(res.user?.email ?? data.email);
    } catch (err) {
      const failure = registerFailure(err);
      if (failure.legalChanged) {
        resetField('agreed');
        legal.setData(null);
        legal.refetch();
        setAuthError('The Terms of Service or Privacy Policy changed. Review the current version and accept it to continue.');
      } else if (failure.duplicateField) {
        setError(failure.duplicateField, { type: 'server', message: failure.message });
      } else {
        setAuthError(applyFieldErrors(failure, setError, SERVER_FIELDS) ?? '');
      }
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Only while this screen is in front: it stays mounted under the dashboard after sign-up/sign-in */}
      {isFocused && <StatusBar style="light" />}
      {/* Branded header */}
      <View style={[styles.header, {
        backgroundColor: active.color,
        paddingTop: insets.top + sh(16),
        paddingBottom: sh(22),
        paddingHorizontal: s(20),
        gap: s(6),
      }]}>
        <View style={[styles.headerLogoRow, { gap: s(8) }]}>
          <View style={[styles.headerIconBg, { width: s(36), height: s(36), borderRadius: s(18) }]}>
            <Ionicons name="heart" size={s(18)} color={active.color} />
          </View>
          <Text style={[styles.headerLogoText, { fontSize: s(20) }]}>
            <Text style={{ color: WHITE }}>Care</Text>
            <Text style={{ color: 'rgba(255,255,255,0.75)' }}>Nexus</Text>
          </Text>
        </View>
        <Text style={[styles.headerTitle, { fontSize: s(22) }]} accessibilityRole="header">Create account</Text>
        <Text style={[styles.headerSub, { fontSize: s(12) }]}>Join CareNexus</Text>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, {
          padding: s(18),
          paddingBottom: insets.bottom + sh(32),
          gap: s(4),
        }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {createdEmail ? (
          <View style={styles.created}>
            <Text accessibilityRole="header" style={styles.createdHeading}>Check your inbox</Text>
            <Text style={styles.createdText}>
              Your account has been created. Check {createdEmail} for a link to verify your email address.
              {role === 'doctor' && ' Your clinician account also needs approval before you can sign in.'}
            </Text>
            <ResendVerificationEmail email={createdEmail} accent={active.color} />
            <Link replace href={LOGIN_ROUTE} style={[styles.signinLink, { color: active.color }]}>Back to sign in</Link>
          </View>
        ) : (
        <>
        {/* Role selector */}
        <Text style={[styles.label, { fontSize: s(12), marginBottom: s(8) }]}>I am a</Text>
        <View style={[styles.roleRow, { gap: s(8), marginBottom: s(16) }]} accessibilityRole="radiogroup" accessibilityLabel="I am a">
          {REGISTER_ROLES.map(r => {
            const on = role === r.key;
            return (
              <TouchableOpacity
                key={r.key}
                style={[
                  styles.roleBtn,
                  { gap: s(4), borderRadius: s(10), paddingVertical: s(10) },
                  on && { borderColor: r.color, backgroundColor: r.bg },
                ]}
                onPress={() => {
                  setRole(r.key);
                  setAuthError('');
                  if (r.key !== 'doctor') clearErrors([...CLINICIAN_FIELDS]);
                }}
                disabled={loading}
                activeOpacity={0.8}
                accessibilityRole="radio"
                accessibilityLabel={r.label}
                accessibilityState={{ selected: on, checked: on, disabled: loading }}
              >
                <Ionicons name={r.icon} size={s(20)} color={on ? r.color : GRAY} />
                <Text style={[styles.roleLabel, { fontSize: s(10) }, on && { color: r.color, fontWeight: '700' }]}>
                  {r.label}
                </Text>
                {on && (
                  <View style={[styles.roleCheck, {
                    backgroundColor: r.color, width: s(15), height: s(15), borderRadius: s(8),
                  }]}>
                    <Ionicons name="checkmark" size={s(9)} color={WHITE} />
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Name row */}
        <View style={[styles.twoCol, { gap: s(10) }]}>
          <View style={{ flex: 1 }}>
            <Controller control={control} name="firstName"
              render={({ field: { onChange, value } }) => (
                <Field s={s} label="First Name" icon="person-outline" placeholder="John"
                  value={value} onChangeText={onChange} error={errors.firstName?.message} />
              )}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Controller control={control} name="lastName"
              render={({ field: { onChange, value } }) => (
                <Field s={s} label="Last Name" icon="person-outline" placeholder="Smith"
                  value={value} onChangeText={onChange} error={errors.lastName?.message} />
              )}
            />
          </View>
        </View>

        <Controller control={control} name="email"
          render={({ field: { onChange, value } }) => (
            <Field s={s} label="Email Address" icon="mail-outline" placeholder="you@example.com"
              value={value} onChangeText={onChange} keyboardType="email-address" error={errors.email?.message} />
          )}
        />

        <View style={{ marginBottom: s(12) }}>
          <Text style={[styles.label, { fontSize: s(12), marginBottom: s(6) }]}>Phone Number</Text>
          <Controller control={control} name="phone"
            render={({ field: { onChange, value } }) => (
              <PhoneInput value={value} onChange={onChange}
                error={errors.phone?.message} accentColor={active.color} scale={s} />
            )}
          />
        </View>

        {role === 'doctor' && (
          <>
            <Controller control={control} name="licenseNo"
              render={({ field: { onChange, value } }) => (
                <Field s={s} label="Licence number" icon="card-outline" placeholder="As shown on your licence"
                  value={value} onChangeText={onChange} autoCapitalize="characters"
                  maxLength={REGISTER_LIMITS.licenseNo} error={errors.licenseNo?.message} />
              )}
            />
            <Controller control={control} name="specialization"
              render={({ field: { onChange, value } }) => (
                <Field s={s} label="Specialization" icon="medkit-outline" placeholder="Enter your specialty"
                  value={value} onChangeText={onChange}
                  maxLength={REGISTER_LIMITS.specialization} error={errors.specialization?.message} />
              )}
            />
            <Controller control={control} name="licensingBody"
              render={({ field: { onChange, value } }) => (
                <Field s={s} label="Licensing body (optional)" icon="business-outline" placeholder="Name of the issuing council"
                  value={value} onChangeText={onChange}
                  maxLength={REGISTER_LIMITS.licensingBody} error={errors.licensingBody?.message} />
              )}
            />
            <Controller control={control} name="licenseCountry"
              render={({ field: { onChange, value } }) => (
                <Field s={s} label="Licence country code (optional)" icon="globe-outline" placeholder="Two letters, such as ZW"
                  value={value} onChangeText={onChange} autoCapitalize="characters"
                  maxLength={2} error={errors.licenseCountry?.message} />
              )}
            />
          </>
        )}

        {/* Password */}
        <Controller control={control} name="password"
          render={({ field: { onChange, value } }) => (
            <Field s={s} label="Password" icon="lock-closed-outline" placeholder="Min. 8 characters" textContentType="newPassword" autoComplete="new-password"
              value={value} onChangeText={onChange} secureTextEntry={!showPass} error={errors.password?.message}
              rightEl={
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={showPass ? 'Hide password' : 'Show password'} onPress={() => setShowPass(v => !v)} style={{ padding: s(4) }} activeOpacity={0.7}>
                  <Ionicons name={showPass ? 'eye-off-outline' : 'eye-outline'} size={s(16)} color={GRAY} />
                </TouchableOpacity>
              }
            />
          )}
        />
        {passwordValue?.length > 0 && (
          <View style={[styles.strengthRow, { gap: s(5), marginBottom: s(10), marginTop: -s(6) }]}>
            {[1, 2, 3].map(i => (
              <View key={i} style={[styles.strengthBar, { backgroundColor: i <= strength.level ? strength.color : BORDER }]} />
            ))}
            <Text style={[styles.strengthLabel, { fontSize: s(10), color: strength.color }]}>{strength.label}</Text>
          </View>
        )}

        <Controller control={control} name="confirmPassword"
          render={({ field: { onChange, value } }) => (
            <Field s={s} label="Confirm Password" icon="lock-closed-outline" placeholder="Re-enter password" textContentType="newPassword" autoComplete="new-password"
              value={value} onChangeText={onChange} secureTextEntry={!showConf} error={errors.confirmPassword?.message}
              rightEl={
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={showConf ? 'Hide password confirmation' : 'Show password confirmation'} onPress={() => setShowConf(v => !v)} style={{ padding: s(4) }} activeOpacity={0.7}>
                  <Ionicons name={showConf ? 'eye-off-outline' : 'eye-outline'} size={s(16)} color={GRAY} />
                </TouchableOpacity>
              }
            />
          )}
        />

        <View style={styles.legalLinks}>
          <Link href={LEGAL_TERMS_ROUTE as Href} style={[styles.termsLink, { color: active.color }]}>Terms of Service</Link>
          <Link href={LEGAL_PRIVACY_ROUTE as Href} style={[styles.termsLink, { color: active.color }]}>Privacy Policy</Link>
        </View>
        {legal.loading && <Text accessibilityLiveRegion="polite" style={styles.createdText}>Loading the current terms…</Text>}
        {legal.error && (
          <View style={styles.legalLinks}>
            <Text accessibilityRole="alert" style={styles.fieldErrorText}>{LEGAL_LOAD_ERROR}</Text>
            <TouchableOpacity accessibilityRole="button" onPress={legal.refetch}>
              <Text style={[styles.termsLink, { color: active.color }]}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}

        <Controller control={control} name="agreed"
          render={({ field: { onChange } }) => (
            <TouchableOpacity
              style={[styles.termsRow, { gap: s(10), marginBottom: s(6), marginTop: s(4) }]}
              onPress={() => onChange(!agreedValue)}
              activeOpacity={0.8}
              disabled={!legal.data || loading}
              accessibilityRole="checkbox"
              accessibilityLabel="I agree to the Terms of Service and Privacy Policy"
              accessibilityState={{ checked: !!agreedValue, disabled: !legal.data || loading }}
            >
              <View style={[styles.checkbox, {
                width: s(20), height: s(20), borderRadius: s(5),
              }, agreedValue ? { backgroundColor: active.color, borderColor: active.color } : undefined]}>
                {agreedValue && <Ionicons name="checkmark" size={s(12)} color={WHITE} />}
              </View>
              <Text style={[styles.termsText, { fontSize: s(12) }]}>I agree to the Terms of Service and Privacy Policy</Text>
            </TouchableOpacity>
          )}
        />
        {!!errors.agreed && (
          <View style={[styles.fieldError, { gap: s(4), marginBottom: s(10) }]}>
            <Ionicons name="alert-circle-outline" size={s(12)} color={RED} />
            <Text style={[styles.fieldErrorText, { fontSize: s(11) }]}>{errors.agreed.message}</Text>
          </View>
        )}

        {/* Auth error */}
        {!!authError && (
          <View
            style={[styles.fieldError, { gap: s(6), marginBottom: s(8), padding: s(10), backgroundColor: '#FEF2F2', borderRadius: s(8) }]}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            <Ionicons name="alert-circle-outline" size={s(14)} color={RED} />
            <Text style={[styles.fieldErrorText, { fontSize: s(12), flex: 1 }]}>{authError}</Text>
          </View>
        )}

        {/* Submit */}
        <TouchableOpacity
          style={[styles.submitBtn, {
            backgroundColor: active.color,
            borderRadius: s(12), paddingVertical: s(15),
            gap: s(8), marginTop: s(4),
            opacity: loading || !legal.data ? 0.7 : 1,
          }]}
          onPress={handleSubmit(onSubmit)}
          activeOpacity={0.85}
          disabled={loading || !legal.data}
          accessibilityRole="button"
          accessibilityLabel="Create account"
          accessibilityState={{ disabled: loading || !legal.data, busy: loading }}
        >
          <Ionicons name="person-add-outline" size={s(18)} color={WHITE} />
          <Text style={[styles.submitText, { fontSize: s(15) }]}>
            {loading ? 'Creating account…' : 'Create Account'}
          </Text>
        </TouchableOpacity>

        {/* Sign in */}
        <View style={[styles.signinRow, { marginTop: s(16) }]}>
          <Text style={[styles.signinText, { fontSize: s(12) }]}>Already have an account? </Text>
          <TouchableOpacity activeOpacity={0.7} onPress={() => router.push(LOGIN_ROUTE)} accessibilityRole="link" accessibilityLabel="Sign in">
            <Text style={[styles.signinLink, { fontSize: s(12), color: active.color }]}>Sign in</Text>
          </TouchableOpacity>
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

  label: { fontWeight: '600', color: TEXT },

  roleRow: { flexDirection: 'row' },
  roleBtn: { flex: 1, alignItems: 'center', borderWidth: 1.5, borderColor: BORDER, position: 'relative' },
  roleLabel: { color: GRAY, textAlign: 'center' },
  roleCheck: { position: 'absolute', top: -6, right: -6, alignItems: 'center', justifyContent: 'center' },

  twoCol: { flexDirection: 'row' },

  inputRow:       { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, backgroundColor: BG },
  input:          { flex: 1, color: TEXT },
  fieldError:     { flexDirection: 'row', alignItems: 'center' },
  fieldErrorText: { color: RED },

  strengthRow:   { flexDirection: 'row', alignItems: 'center' },
  strengthBar:   { flex: 1, height: 3, borderRadius: 2 },
  strengthLabel: { fontWeight: '600', width: 40 },

  termsRow:  { flexDirection: 'row', alignItems: 'flex-start' },
  checkbox:  { borderWidth: 1.5, borderColor: BORDER, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  termsText: { flex: 1, color: GRAY, lineHeight: 18 },
  termsLink: { fontWeight: '600', textDecorationLine: 'underline' },
  legalLinks: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginVertical: 8 },

  created: { gap: 12, paddingVertical: 16 },
  createdHeading: { color: TEXT, fontSize: 24, fontWeight: '700' },
  createdText: { color: '#334155', fontSize: 14, lineHeight: 21 },

  submitBtn:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  submitText: { fontWeight: '700', color: WHITE },

  signinRow:  { flexDirection: 'row', justifyContent: 'center', alignItems: 'center' },
  signinText: { color: GRAY },
  signinLink: { fontWeight: '700' },
});
