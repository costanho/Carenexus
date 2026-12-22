import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, AppState, BackHandler, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text,
  TextInput, TouchableOpacity, useWindowDimensions, View,
} from 'react-native';
import { apiError } from '@/lib/api/errors';
import { useIdempotencyKey } from '@/lib/api/idempotency';
import {
  ACCESS_LEVEL_OPTIONS, allDataFlags, isLockedByManage, PERMISSION_OPTIONS, presetDataFlags, VIEW_HELD_BY_MANAGE_NOTE,
} from '@/lib/caregiver/access';
import { createDependent } from '@/lib/caregiver/api';
import { CREATE_DEPENDENT_STEPS, createDependentSchema, toCreateDependentBody } from '@/lib/caregiver/schemas';
import type { AccessLevel, BloodType, CreateDependentBody, DataFlags, Gender } from '@/lib/caregiver/types';
import { confirmAction } from '@/lib/ui/dialogs';

const WHITE      = '#FFFFFF';
const TEXT       = '#111827';
const GRAY       = '#6B7280';
const GRAY2      = '#6B7280';
const BORDER     = '#E5E7EB';
const BG         = '#F9FAFB';
const PURPLE     = '#7C3AED';
const PURPLE_BG  = '#F5F3FF';
const PURPLE_LIGHT = '#EDE9FE';
const GREEN      = '#047857';
const RED        = '#B91C1C';

// ─── Scaling ──────────────────────────────────────────────────────────────────

function useScale() {
  const { width } = useWindowDimensions();
  const s = (n: number) => Math.round(n * (width / 390));
  return { s };
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface PersonalForm {
  first_name: string; last_name: string;
  email: string; phone: string; password: string;
}
interface HealthForm {
  date_of_birth: string; gender: Gender | '';
  blood_type: BloodType | '';
  allergies: string[]; chronic_conditions: string[];
}
interface AccessForm extends DataFlags {
  relationship: string; access_level: AccessLevel; expires_at: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Temporary password: 12 random characters with at least one letter and one digit (backend rule:
// at least 8 characters with a letter and a number).
function generatePassword() {
  const crypto = globalThis.crypto;
  if (typeof crypto?.getRandomValues !== 'function') return '';
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits  = '23456789';
  const all     = letters + digits;
  const buf = new Uint8Array(1);
  function index(length: number) {
    const limit = 256 - (256 % length);
    do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
    return buf[0] % length;
  }
  const pick = (set: string) => set[index(set.length)];
  const chars = [pick(letters), pick(digits), ...Array.from({ length: 10 }, () => pick(all))];
  for (let i = chars.length - 1; i > 0; i--) {
    const j = index(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function MLabel({ text, required, s }: { text: string; required?: boolean; s: (n: number) => number }) {
  return (
    <Text style={[styles.label, { fontSize: s(13), marginBottom: s(4) }]}>
      {text}{required && <Text style={{ color: RED }}> *</Text>}
    </Text>
  );
}

function MInput({ value, onChange, placeholder, error, secureTextEntry, sensitive, keyboardType, label, s }: {
  value: string; onChange: (v: string) => void; placeholder?: string;
  error?: string; secureTextEntry?: boolean; sensitive?: boolean; keyboardType?: any;
  /** Spoken name of the field (the visible label is a separate Text). */
  label?: string;
  s: (n: number) => number;
}) {
  return (
    <View style={{ marginBottom: s(4) }}>
      <TextInput
        style={[styles.input, { fontSize: s(14), borderRadius: s(10), paddingHorizontal: s(14), paddingVertical: s(11) }, !!error && styles.inputError]}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={GRAY2}
        secureTextEntry={secureTextEntry}
        contextMenuHidden={sensitive}
        keyboardType={keyboardType}
        autoCapitalize="none"
        accessibilityLabel={label}
        accessibilityHint={error || undefined}
      />
      {error ? <Text style={[styles.errorText, { fontSize: s(11), marginTop: s(3) }]} accessibilityLiveRegion="polite">{error}</Text> : null}
    </View>
  );
}

function MSelectRow<T extends string>({ options, value, onChange, label, s }: {
  options: { value: T; label: string }[]; value: T | ''; onChange: (v: T) => void;
  /** Group name read before each option, e.g. "Gender". */
  label?: string;
  s: (n: number) => number;
}) {
  return (
    <View style={[styles.selectRow, { gap: s(8), marginBottom: s(4) }]} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map(o => (
        <TouchableOpacity
          key={o.value}
          style={[styles.selectChip, { borderRadius: s(8), paddingHorizontal: s(12), paddingVertical: s(8) }, value === o.value && styles.selectChipActive]}
          activeOpacity={0.7}
          onPress={() => onChange(o.value)}
          accessibilityRole="radio"
          accessibilityLabel={label ? `${label}: ${o.label}` : o.label}
          accessibilityState={{ selected: value === o.value, checked: value === o.value }}
        >
          <Text style={[styles.selectChipText, { fontSize: s(12) }, value === o.value && styles.selectChipTextActive]}>
            {o.label}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

function MTagInput({ tags, onAdd, onRemove, placeholder, s }: {
  tags: string[]; onAdd: (t: string) => void; onRemove: (i: number) => void;
  placeholder?: string; s: (n: number) => number;
}) {
  const [text, setText] = useState('');
  function add() {
    const t = text.trim();
    if (t && !tags.includes(t)) { onAdd(t); setText(''); }
  }
  return (
    <View style={{ gap: s(8), marginBottom: s(4) }}>
      <View style={[styles.tagChips, { gap: s(6) }]}>
        {tags.map((t, i) => (
          <View key={i} style={[styles.tagChip, { borderRadius: s(20), paddingHorizontal: s(10), paddingVertical: s(4), gap: s(5) }]}>
            <Text style={[styles.tagChipText, { fontSize: s(12), flexShrink: 1 }]}>{t}</Text>
            <TouchableOpacity
              onPress={() => onRemove(i)}
              hitSlop={{ top: 6, right: 6, bottom: 6, left: 6 }}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${t}`}
            >
              <Ionicons name="close" size={s(12)} color={PURPLE} importantForAccessibility="no" />
            </TouchableOpacity>
          </View>
        ))}
      </View>
      <View style={[styles.tagInputRow, { gap: s(8) }]}>
        <TextInput
          style={[styles.tagInput, { flex: 1, fontSize: s(13), borderRadius: s(10), paddingHorizontal: s(12), paddingVertical: s(9) }]}
          value={text}
          onChangeText={setText}
          placeholder={placeholder ?? 'Type and press Add…'}
          placeholderTextColor={GRAY2}
          onSubmitEditing={add}
          returnKeyType="done"
          blurOnSubmit={false}
          accessibilityLabel={placeholder}
        />
        <TouchableOpacity
          style={[styles.tagAddBtn, { borderRadius: s(10), paddingHorizontal: s(14), paddingVertical: s(9) }]}
          onPress={add}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Add"
        >
          <Text style={[styles.tagAddBtnText, { fontSize: s(13) }]}>Add</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function MPermSwitch({ label, value, onChange, s, disabled = false, note }: {
  label: string; value: boolean; onChange: (v: boolean) => void; s: (n: number) => number; disabled?: boolean;
  note?: string;
}) {
  return (
    <TouchableOpacity
      style={[styles.permRow, { paddingVertical: s(11), borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: BORDER }]}
      activeOpacity={0.7}
      onPress={() => onChange(!value)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      accessibilityHint={note}
    >
      <View style={{ flex: 1 }}>
        <Text style={[styles.permLabel, { fontSize: s(13) }]}>{label}</Text>
        {note ? <Text style={[styles.cardSub, { fontSize: s(11) }]}>{note}</Text> : null}
      </View>
      <View style={[styles.toggle, { width: s(40), height: s(22), borderRadius: s(11) }, value && styles.toggleOn]}>
        <View style={[styles.toggleThumb, { width: s(18), height: s(18), borderRadius: s(9) }, value && styles.toggleThumbOn]} />
      </View>
    </TouchableOpacity>
  );
}

// ─── Stepper ──────────────────────────────────────────────────────────────────

const STEPS = ['Personal', 'Health', 'Access'];

function MStepper({ current, s }: { current: number; s: (n: number) => number }) {
  return (
    <View
      style={[styles.stepper, { borderRadius: s(14), padding: s(14), marginBottom: s(16) }]}
      accessible
      accessibilityLabel={`Step ${current + 1} of ${STEPS.length}: ${STEPS[current]}`}
    >
      {STEPS.map((label, i) => {
        const done   = i < current;
        const active = i === current;
        return (
          <View key={i} style={styles.stepItem}>
            <View style={[
              styles.stepCircle,
              { width: s(28), height: s(28), borderRadius: s(14) },
              active && styles.stepCircleActive,
              done   && styles.stepCircleDone,
            ]}>
              {done
                ? <Ionicons name="checkmark" size={s(13)} color={WHITE} />
                : <Text style={[styles.stepNum, { fontSize: s(12) }, (active || done) && { color: WHITE }]}>{i + 1}</Text>}
            </View>
            <Text style={[styles.stepLabel, { fontSize: s(10) }, active && styles.stepLabelActive]} numberOfLines={1}>{label}</Text>
            {i < STEPS.length - 1 && <View style={[styles.stepLine, done && styles.stepLineDone]} />}
          </View>
        );
      })}
    </View>
  );
}

// ─── Section Card ─────────────────────────────────────────────────────────────

function MCard({ title, sub, s, children }: { title: string; sub?: string; s: (n: number) => number; children: React.ReactNode }) {
  return (
    <View style={[styles.card, { borderRadius: s(14), padding: s(16), gap: s(12), marginBottom: s(16) }]}>
      <Text style={[styles.cardTitle, { fontSize: s(16) }]} accessibilityRole="header">{title}</Text>
      {sub && <Text style={[styles.cardSub, { fontSize: s(12), marginTop: -s(6) }]}>{sub}</Text>}
      {children}
    </View>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function PatientProxyMobileAddDependent({
  onDone,
  onCancel,
}: {
  onDone:   (patientSystemId: string) => void;
  onCancel: () => void;
}) {
  const { s } = useScale();
  const [step, setStep] = useState(0);

  const [personal, setPersonal] = useState<PersonalForm>({
    first_name: '', last_name: '', email: '', phone: '', password: '',
  });
  const [health, setHealth] = useState<HealthForm>({
    date_of_birth: '', gender: '', blood_type: '', allergies: [], chronic_conditions: [],
  });
  const [access, setAccess] = useState<AccessForm>(() => ({
    relationship: '', access_level: 'FULL_ACCESS', expires_at: '', ...allDataFlags(true),
  }));

  const [guardianAttested, setGuardianAttested] = useState(false);
  const [giveSignIn, setGiveSignIn] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState('');
  const [created, setCreated] = useState<(CreateDependentBody & { patientSystemId: string }) | null>(null);
  const [retryBody, setRetryBody] = useState<CreateDependentBody | null>(null);
  const [pwVisible, setPwVisible] = useState(false);
  const busy = useRef(false);
  const key = useIdempotencyKey();
  const dirty = !!(personal.first_name || personal.last_name || personal.email || personal.phone || health.date_of_birth);

  const goBack = useCallback(async () => {
    if (busy.current) return;
    if (created) { onDone(created.patientSystemId); return; }
    if (step > 0 && !retryBody) { setStep(step - 1); return; }
    if (retryBody) {
      const confirmed = await confirmAction(
        'Leave without confirming?',
        'Check your loved ones before starting another request. This one may already have succeeded.',
        'Leave',
      );
      if (!confirmed) return;
    } else if (dirty && !await confirmAction('Discard this draft?', 'Your unsaved details will be cleared.', 'Discard', true)) {
      return;
    }
    onCancel();
  }, [created, dirty, onCancel, onDone, retryBody, step]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => { void goBack(); return true; });
    const app = AppState.addEventListener('change', state => {
      if (state !== 'active') setPwVisible(false);
    });
    return () => { back.remove(); app.remove(); };
  }, [goBack]);

  function setP(k: keyof PersonalForm, value: string) {
    setPersonal(p => ({ ...p, [k]: value }));
  }
  function setH<K extends keyof HealthForm>(k: K, value: HealthForm[K]) {
    setHealth(h => ({ ...h, [k]: value }));
  }
  function setA<K extends keyof AccessForm>(k: K, value: AccessForm[K]) {
    setAccess(a => ({ ...a, [k]: value }));
  }

  function changeAccessLevel(level: AccessLevel) {
    setAccess(a => ({ ...a, access_level: level, ...presetDataFlags(level, a) }));
  }

  function changeSignIn(enabled: boolean) {
    setGiveSignIn(enabled);
    if (!enabled) {
      setPersonal(p => ({ ...p, email: '', password: '' }));
      setPwVisible(false);
    }
  }

  function regeneratePassword() {
    const password = generatePassword();
    if (password) setP('password', password);
    else setErrors(previous => ({ ...previous, password: 'Enter a temporary password to continue.' }));
  }

  function validatedDraft() {
    return createDependentSchema.safeParse({
      ...access,
      firstName: personal.first_name,
      lastName: personal.last_name,
      email: giveSignIn ? personal.email : '',
      phone: personal.phone,
      password: giveSignIn ? personal.password : '',
      dateOfBirth: health.date_of_birth.trim(),
      gender: health.gender,
      bloodType: health.blood_type,
      allergies: health.allergies,
      chronicConditions: health.chronic_conditions,
      accessLevel: access.access_level,
      expiresOn: access.expires_at.trim(),
      guardianAttested,
      canMessageCareTeam: false,
      canJoinCalls: false,
    });
  }

  function nextStep() {
    const result = validatedDraft();
    const issues = result.success ? [] : result.error.issues;
    const fieldErrors = Object.fromEntries(CREATE_DEPENDENT_STEPS[step].flatMap(field => {
      const issue = issues.find(issue => issue.path[0] === field);
      return issue ? [[field, issue.message]] : [];
    }));
    if (step === 0 && giveSignIn && !personal.email.trim()) fieldErrors.email = 'Email address is required';
    setErrors(fieldErrors);
    if (Object.keys(fieldErrors).length === 0) setStep(current => current + 1);
  }

  async function submit(body: CreateDependentBody) {
    if (busy.current) return;
    busy.current = true;
    setSubmitting(true);
    setSubmitErr('');
    try {
      const grant = await createDependent(body, key.current());
      setRetryBody(null);
      setPwVisible(false);
      setCreated({ ...body, patientSystemId: grant.patientSystemId });
      setPersonal(p => ({ ...p, password: '' }));
    } catch (err) {
      const failure = apiError(err, 'Could not add your loved one. Please try again.');
      if (failure.status === 0 || failure.status >= 500 || failure.code === 'IDEMPOTENCY_IN_PROGRESS') {
        setRetryBody(body);
        setSubmitErr('We could not confirm that your loved one was added. Retry to send the same request.');
      } else {
        setRetryBody(null);
        key.renew();
        setSubmitErr(failure.message);
      }
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }

  function handleSubmit() {
    const result = validatedDraft();
    if (!result.success || (giveSignIn && !personal.email.trim())) {
      const errors: Record<string, string> = result.success
        ? {}
        : Object.fromEntries(result.error.issues.map(issue => [String(issue.path[0]), issue.message]));
      if (giveSignIn && !personal.email.trim()) errors.email = 'Email address is required';
      setErrors(errors);
      const invalid = CREATE_DEPENDENT_STEPS.findIndex(fields => fields.some(field => errors[field]));
      if (invalid >= 0) setStep(invalid);
      return;
    }
    void submit(toCreateDependentBody(result.data));
  }

  if (retryBody) {
    return (
      <ScrollView contentContainerStyle={{ padding: s(16) }} style={{ flex: 1, backgroundColor: BG }}>
        <MCard title="Confirm the request" sub="Retry the same request to avoid creating a second account." s={s}>
          {submitErr ? <Text accessibilityRole="alert" style={styles.errorBannerText}>{submitErr}</Text> : null}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Retry adding loved one"
            accessibilityState={{ disabled: submitting, busy: submitting }}
            disabled={submitting}
            onPress={() => { void submit(retryBody); }}
            style={[styles.primaryBtn, { borderRadius: s(10), padding: s(12) }]}
          >
            <Text style={[styles.primaryBtnText, { fontSize: s(14) }]}>{submitting ? 'Retrying…' : 'Retry adding loved one'}</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" disabled={submitting} onPress={() => { void goBack(); }}>
            <Text style={styles.backBtnText}>Back to dashboard</Text>
          </TouchableOpacity>
        </MCard>
      </ScrollView>
    );
  }

  // ── Success ──────────────────────────────────────────────────────────────────
  if (created) {
    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: BG }}
        contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: s(24), paddingBottom: s(24) }}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.successCard, { borderRadius: s(20), padding: s(28), gap: s(14), width: '100%' }]}>
          <View style={{ alignItems: 'center' }}>
            <Ionicons name="checkmark-circle" size={s(64)} color={GREEN} />
          </View>
          <Text style={[styles.successTitle, { fontSize: s(22), textAlign: 'center' }]} accessibilityRole="header">Loved One Added!</Text>
          <Text style={[styles.cardSub, { fontSize: s(13), textAlign: 'center', lineHeight: s(20) }]}>
            {created.firstName} {created.lastName} has been added as a linked patient under your care.
          </Text>
          <Text style={[styles.cardSub, { fontSize: s(12), textAlign: 'center', lineHeight: s(18) }]}>
            Next, CareNexus checks that you are {created.firstName}&apos;s parent or legal guardian. Until then you see
            only the profile, and {created.firstName} cannot sign in yet. The rest of the access you chose starts once
            you are verified, and we will notify you.
          </Text>

          {created.email && created.password ? (
            <View style={[styles.credentialsBox, { borderRadius: s(12), padding: s(16), gap: s(10) }]}>
              <Text style={[styles.cardTitle, { fontSize: s(13) }]}>Sign-in details</Text>
              <View style={[styles.credRow, { gap: s(8) }]}>
                <Text style={[styles.cardSub, { fontSize: s(12) }]}>Email</Text>
                <Text style={[styles.credValue, { fontSize: s(13) }]} numberOfLines={2}>{created.email}</Text>
              </View>
              <View style={[styles.credRow, { gap: s(8) }]}>
                <Text style={[styles.cardSub, { fontSize: s(12) }]}>Temporary password</Text>
                <Text style={[styles.credValue, { fontSize: s(13) }]}>
                  {pwVisible ? created.password : '••••••••'}
                </Text>
                <TouchableOpacity
                  onPress={() => setPwVisible(value => !value)}
                  accessibilityRole="button"
                  accessibilityLabel={pwVisible ? 'Hide password' : 'Show password'}
                  hitSlop={8}
                >
                  <Ionicons name={pwVisible ? 'eye-off-outline' : 'eye-outline'} size={s(18)} color={GRAY} importantForAccessibility="no" />
                </TouchableOpacity>
              </View>
              <Text style={[styles.cardSub, { fontSize: s(11) }]}>
                Share the temporary password with {created.firstName} in person. This screen shows it only once. These
                details work once you are verified as {created.firstName}&apos;s guardian.
              </Text>
            </View>
          ) : (
            <Text style={[styles.cardSub, { fontSize: s(13) }]}>
              You manage this account for now. Once you are verified as their guardian, open the loved one’s profile
              to invite them to sign in.
            </Text>
          )}

          <TouchableOpacity
            style={[styles.primaryBtn, { borderRadius: s(12), paddingVertical: s(14), marginTop: s(4) }]}
            onPress={() => onDone(created.patientSystemId)}
            activeOpacity={0.8}
            accessibilityRole="button"
          >
            <Text style={[styles.primaryBtnText, { fontSize: s(15) }]}>Back to Dashboard</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  }

  // ── Form ─────────────────────────────────────────────────────────────────────
  // The top nav above already pads for the status bar, so no safe-area top inset here.
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView
      style={{ flex: 1, backgroundColor: BG }}
      contentContainerStyle={{ padding: s(16), paddingBottom: s(24) }}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
    >
      {/* Header */}
      <View style={[styles.pageHeader, { gap: s(4), marginBottom: s(16) }]}>
        <TouchableOpacity
          style={[styles.backBtn, { gap: s(6), marginBottom: s(6) }]}
          onPress={() => { void goBack(); }}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Back to dashboard"
        >
          <Ionicons name="arrow-back-outline" size={s(18)} color={GRAY} importantForAccessibility="no" />
          <Text style={[styles.backBtnText, { fontSize: s(13) }]}>Back</Text>
        </TouchableOpacity>
        <Text style={[styles.successTitle, { fontSize: s(20) }]} accessibilityRole="header">Add Loved One</Text>
        <Text style={[styles.cardSub, { fontSize: s(12) }]}>Register a new patient under your proxy care</Text>
      </View>

      {/* Stepper */}
      <MStepper current={step} s={s} />

      {/* ── Step 1: Personal Details ── */}
      {step === 0 && (
        <MCard title="Personal Details" sub="Basic identity information for the new patient account" s={s}>
          <View style={{ gap: s(6) }}>
            <View style={{ flexDirection: 'row', gap: s(10) }}>
              <View style={{ flex: 1 }}>
                <MLabel text="First Name" required s={s} />
                <MInput value={personal.first_name} onChange={v => setP('first_name', v)} placeholder="Thomas" error={errors.firstName} label="First name" s={s} />
              </View>
              <View style={{ flex: 1 }}>
                <MLabel text="Last Name" required s={s} />
                <MInput value={personal.last_name} onChange={v => setP('last_name', v)} placeholder="Dube" error={errors.lastName} label="Last name" s={s} />
              </View>
            </View>

            <MLabel text="Phone number (optional)" s={s} />
            <MInput value={personal.phone} onChange={value => setP('phone', value)} placeholder="+263771234567"
              keyboardType="phone-pad" error={errors.phone} label="Phone number" s={s} />

            <MPermSwitch label="Add sign-in details" value={giveSignIn} onChange={changeSignIn} s={s} />
            {giveSignIn ? (
              <>
                <MLabel text="Email address" required s={s} />
                <MInput value={personal.email} onChange={value => setP('email', value)} placeholder="you@example.com"
                  keyboardType="email-address" error={errors.email} label="Email address" s={s} />
                <MLabel text="Temporary password" required s={s} />
                <View style={{ flexDirection: 'row', gap: s(8), alignItems: 'center' }}>
                  <View style={{ flex: 1 }}>
                    <MInput value={personal.password} onChange={value => setP('password', value)} secureTextEntry={!pwVisible}
                      sensitive error={errors.password} label="Temporary password" s={s} />
                  </View>
                  <TouchableOpacity
                    style={[styles.iconBtn, { width: s(42), height: s(42), borderRadius: s(10) }]}
                    onPress={() => setPwVisible(value => !value)}
                    accessibilityRole="button"
                    accessibilityLabel={pwVisible ? 'Hide password' : 'Show password'}
                  >
                    <Ionicons name={pwVisible ? 'eye-off-outline' : 'eye-outline'} size={s(16)} color={GRAY} importantForAccessibility="no" />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.iconBtn, { width: s(42), height: s(42), borderRadius: s(10) }]}
                    onPress={regeneratePassword}
                    accessibilityRole="button"
                    accessibilityLabel="Generate a temporary password"
                  >
                    <Ionicons name="refresh-outline" size={s(16)} color={PURPLE} importantForAccessibility="no" />
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <Text style={[styles.hint, { fontSize: s(11) }]}>Manage this account for now and invite your loved one to sign in later.</Text>
            )}
          </View>
        </MCard>
      )}

      {/* ── Step 2: Health Profile ── */}
      {step === 1 && (
        <MCard title="Health Profile" sub="Medical and demographic information" s={s}>
          <View style={{ gap: s(6) }}>
            <MLabel text="Date of birth (optional)" s={s} />
            <MInput value={health.date_of_birth} onChange={v => setH('date_of_birth', v)} placeholder="YYYY-MM-DD" error={errors.dateOfBirth} label="Date of birth, YYYY-MM-DD" s={s} />

            <MLabel text="Gender (optional)" s={s} />
            <MSelectRow<Gender>
              options={[{ value: 'MALE', label: 'Male' }, { value: 'FEMALE', label: 'Female' }, { value: 'OTHER', label: 'Other' }]}
              value={health.gender}
              onChange={v => setH('gender', v)}
              label="Gender"
              s={s}
            />
            {errors.gender ? <Text style={[styles.errorText, { fontSize: s(11) }]}>{errors.gender}</Text> : null}

            <MLabel text="Blood type (optional)" s={s} />
            <MSelectRow<BloodType>
              options={(['A+','A-','B+','B-','O+','O-','AB+','AB-'] as BloodType[]).map(v => ({ value: v, label: v }))}
              value={health.blood_type}
              onChange={v => setH('blood_type', v)}
              label="Blood type"
              s={s}
            />
            {errors.bloodType ? <Text style={[styles.errorText, { fontSize: s(11) }]}>{errors.bloodType}</Text> : null}

            <MLabel text="Known Allergies" s={s} />
            <MTagInput
              tags={health.allergies}
              onAdd={t => setH('allergies', [...health.allergies, t])}
              onRemove={i => setH('allergies', health.allergies.filter((_, idx) => idx !== i))}
              placeholder="e.g. Penicillin…"
              s={s}
            />

            <MLabel text="Chronic Conditions" s={s} />
            <MTagInput
              tags={health.chronic_conditions}
              onAdd={t => setH('chronic_conditions', [...health.chronic_conditions, t])}
              onRemove={i => setH('chronic_conditions', health.chronic_conditions.filter((_, idx) => idx !== i))}
              placeholder="e.g. Hypertension…"
              s={s}
            />
          </View>
        </MCard>
      )}

      {/* ── Step 3: Access Settings ── */}
      {step === 2 && (
        <MCard title="Access Settings" sub="Define your proxy relationship and permissions" s={s}>
          <View style={{ gap: s(6) }}>
            <MLabel text="Relationship to Patient" required s={s} />
            <MInput value={access.relationship} onChange={v => setA('relationship', v)} placeholder="e.g. Father, Mother, Guardian…" error={errors.relationship} label="Relationship to patient" s={s} />

            <MLabel text="Access Level" required s={s} />
            <View style={{ gap: s(8), marginBottom: s(4) }} accessibilityRole="radiogroup" accessibilityLabel="Access level">
              {ACCESS_LEVEL_OPTIONS.map(opt => (
                <TouchableOpacity
                  key={opt.value}
                  style={[
                    styles.accessCard,
                    { borderRadius: s(12), padding: s(12), gap: s(10) },
                    access.access_level === opt.value && { borderColor: PURPLE, borderWidth: 2 },
                  ]}
                  activeOpacity={0.7}
                  onPress={() => changeAccessLevel(opt.value)}
                  accessibilityRole="radio"
                  accessibilityLabel={`${opt.label}: ${opt.description}`}
                  accessibilityState={{ selected: access.access_level === opt.value, checked: access.access_level === opt.value }}
                >
                  <View style={[styles.accessRadio, { width: s(18), height: s(18), borderRadius: s(9) }, access.access_level === opt.value && { borderColor: PURPLE }]}>
                    {access.access_level === opt.value && (
                      <View style={[styles.accessRadioDot, { width: s(8), height: s(8), borderRadius: s(4), backgroundColor: PURPLE }]} />
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.accessCardLabel, { fontSize: s(13) }, access.access_level === opt.value && { color: PURPLE }]}>{opt.label}</Text>
                    <Text style={[styles.cardSub, { fontSize: s(11) }]}>{opt.description}</Text>
                  </View>
                </TouchableOpacity>
              ))}
            </View>

            {access.access_level === 'CUSTOM' && (
              <View style={[styles.permBox, { borderRadius: s(12), padding: s(14) }]}>
                <Text style={[styles.cardTitle, { fontSize: s(13), marginBottom: s(10) }]} accessibilityRole="header">Individual Permissions</Text>
                {PERMISSION_OPTIONS.map(permission => {
                  // Managing care plans includes viewing them: view stays on while manage is on.
                  const held = isLockedByManage(access.access_level, permission.flag, access);
                  return (
                    <MPermSwitch key={permission.flag} label={permission.label} value={access[permission.flag] || held}
                      disabled={held} note={held ? VIEW_HELD_BY_MANAGE_NOTE : undefined}
                      onChange={value => setA(permission.flag, value)} s={s} />
                  );
                })}
              </View>
            )}

            <MLabel text="Access Expiry Date (optional)" s={s} />
            <MInput value={access.expires_at} onChange={v => setA('expires_at', v)} placeholder="YYYY-MM-DD" error={errors.expiresOn} label="Access expiry date, YYYY-MM-DD, optional" s={s} />
            <Text style={[styles.hint, { fontSize: s(11) }]}>Leave blank if this proxy access should not expire.</Text>
            <MPermSwitch label="I am this person’s parent or legal guardian" value={guardianAttested}
              onChange={setGuardianAttested} s={s} />
            {errors.guardianAttested ? <Text accessibilityRole="alert" style={styles.errorText}>{errors.guardianAttested}</Text> : null}

          </View>
        </MCard>
      )}

      {/* Error banner */}
      {submitErr ? (
        <View style={[styles.errorBanner, { borderRadius: s(10), padding: s(14), gap: s(8), marginBottom: s(12) }]} accessibilityRole="alert" accessibilityLiveRegion="assertive">
          <Ionicons name="alert-circle-outline" size={s(16)} color={RED} importantForAccessibility="no" />
          <Text style={[styles.errorBannerText, { fontSize: s(13) }]}>{submitErr}</Text>
        </View>
      ) : null}

      {/* Navigation */}
      <View style={[styles.navRow, { gap: s(12) }]}>
        <TouchableOpacity
          style={[styles.outlineBtn, { flex: 1, borderRadius: s(10), paddingVertical: s(13), gap: s(6) }]}
          onPress={() => { void goBack(); }}
          disabled={submitting}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={step > 0 ? 'Previous step' : 'Cancel'}
        >
          {step > 0 && <Ionicons name="arrow-back-outline" size={s(16)} color={GRAY} importantForAccessibility="no" />}
          <Text style={[styles.outlineBtnText, { fontSize: s(14) }]}>{step > 0 ? 'Back' : 'Cancel'}</Text>
        </TouchableOpacity>

        {step < 2 ? (
          <TouchableOpacity
            style={[styles.primaryBtn, { flex: 1, borderRadius: s(10), paddingVertical: s(13), gap: s(6) }]}
            onPress={nextStep}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Continue"
          >
            <Text style={[styles.primaryBtnText, { fontSize: s(14) }]}>Continue</Text>
            <Ionicons name="arrow-forward-outline" size={s(16)} color={WHITE} importantForAccessibility="no" />
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[styles.primaryBtn, { flex: 1, borderRadius: s(10), paddingVertical: s(13), gap: s(6) }, submitting && { opacity: 0.5 }]}
            onPress={handleSubmit}
            activeOpacity={0.8}
            disabled={submitting}
            accessibilityRole="button"
            accessibilityLabel={submitting ? 'Adding loved one' : 'Add loved one'}
            accessibilityState={{ disabled: submitting, busy: submitting }}
          >
            {submitting
              ? <ActivityIndicator size="small" color={WHITE} />
              : <>
                  <Ionicons name="person-add-outline" size={s(16)} color={WHITE} importantForAccessibility="no" />
                  <Text style={[styles.primaryBtnText, { fontSize: s(14) }]}>Add Loved One</Text>
                </>
            }
          </TouchableOpacity>
        )}
      </View>
    </ScrollView>
    </KeyboardAvoidingView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  pageHeader: {},
  backBtn:    { flexDirection: 'row', alignItems: 'center' },
  backBtnText:{ color: GRAY },
  successTitle:{ fontWeight: '700', color: TEXT },

  stepper:      { flexDirection: 'row', alignItems: 'center', backgroundColor: WHITE, borderWidth: 1, borderColor: BORDER },
  stepItem:     { flexDirection: 'row', alignItems: 'center', flex: 1 },
  stepCircle:   { borderWidth: 2, borderColor: BORDER, alignItems: 'center', justifyContent: 'center', backgroundColor: WHITE },
  stepCircleActive:{ borderColor: PURPLE, backgroundColor: PURPLE },
  stepCircleDone:  { borderColor: GREEN,  backgroundColor: GREEN  },
  stepNum:      { fontWeight: '700', color: GRAY },
  stepLabel:    { color: GRAY, marginLeft: 5, fontWeight: '500', flexShrink: 1 },
  stepLabelActive: { color: PURPLE, fontWeight: '700' },
  stepLine:     { flex: 1, height: 2, backgroundColor: BORDER, marginHorizontal: 5 },
  stepLineDone: { backgroundColor: GREEN },

  card:      { backgroundColor: WHITE, borderWidth: 1, borderColor: BORDER },
  cardTitle: { fontWeight: '700', color: TEXT },
  cardSub:   { color: GRAY },

  label:     { fontWeight: '600', color: TEXT },
  input:     { borderWidth: 1, borderColor: BORDER, color: TEXT, backgroundColor: WHITE } as any,
  inputError:{ borderColor: RED },
  errorText: { color: RED },
  hint:      { color: GRAY2 },

  iconBtn:   { borderWidth: 1, borderColor: BORDER, alignItems: 'center', justifyContent: 'center', backgroundColor: WHITE },

  selectRow:           { flexDirection: 'row', flexWrap: 'wrap' },
  selectChip:          { borderWidth: 1, borderColor: BORDER },
  selectChipActive:    { borderColor: PURPLE, backgroundColor: PURPLE_BG },
  selectChipText:      { color: GRAY, fontWeight: '500' },
  selectChipTextActive:{ color: PURPLE, fontWeight: '700' },

  tagChips:     { flexDirection: 'row', flexWrap: 'wrap' },
  tagChip:      { flexDirection: 'row', alignItems: 'center', backgroundColor: PURPLE_BG },
  tagChipText:  { color: PURPLE, fontWeight: '500' },
  tagInputRow:  { flexDirection: 'row' },
  tagInput:     { borderWidth: 1, borderColor: BORDER, color: TEXT } as any,
  tagAddBtn:    { borderWidth: 1, borderColor: PURPLE, backgroundColor: PURPLE_BG },
  tagAddBtnText:{ color: PURPLE, fontWeight: '600' },

  accessCard:      { flexDirection: 'row', alignItems: 'flex-start', borderWidth: 1, borderColor: BORDER, backgroundColor: WHITE },
  accessRadio:     { borderWidth: 2, borderColor: BORDER, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  accessRadioDot:  {},
  accessCardLabel: { fontWeight: '700', color: TEXT, marginBottom: 2 },

  permBox:   { backgroundColor: BG, borderWidth: 1, borderColor: BORDER },
  permRow:   { flexDirection: 'row', alignItems: 'center' },
  permLabel: { flex: 1, color: TEXT },
  toggle:    { backgroundColor: BORDER, justifyContent: 'center', paddingHorizontal: 2 },
  toggleOn:  { backgroundColor: PURPLE },
  toggleThumb:   { backgroundColor: WHITE, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 2 } as any,
  toggleThumbOn: { alignSelf: 'flex-end' },

  errorBanner:     { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FEE2E2' },
  errorBannerText: { color: RED, flex: 1 },

  navRow:          { flexDirection: 'row', alignItems: 'center' },
  outlineBtn:      { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: BORDER, backgroundColor: WHITE },
  outlineBtnText:  { color: GRAY, fontWeight: '500' },
  primaryBtn:      { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: PURPLE },
  primaryBtnText:  { color: WHITE, fontWeight: '700' },

  successCard:     { backgroundColor: WHITE, borderWidth: 1, borderColor: BORDER, alignItems: 'stretch' },
  credentialsBox:  { backgroundColor: BG, borderWidth: 1, borderColor: BORDER },
  credRow:         { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  credValue:       { fontWeight: '600', color: TEXT, flexShrink: 1, textAlign: 'right' },
});
