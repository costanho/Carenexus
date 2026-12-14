import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import { caregiverSaveErrorMessage, parseList, type CaregiverDependent } from '@/hooks/use-caregiver-dependents';
import { MobileMessageCareTeamButton } from '../../messages/messaging-actions';
import { useCurrentUser } from '@/hooks/use-current-user';
import { useResource } from '@/hooks/use-resource';
import {
  ACCESS_LEVEL_OPTIONS, COMM_FLAGS, COMM_LABELS, isLockedByManage, keepableDataFlags, lockedBy, narrowingDraftOf, narrowingExpiryError,
  narrowingLevels, PERMISSION_OPTIONS, planNarrowing, VIEW_HELD_BY_MANAGE_NOTE,
} from '@/lib/caregiver/access';
import { fetchDependentProfile, inviteDependent, narrowDependentAccess, updateDependentProfile } from '@/lib/caregiver/api';
import {
  effectivePermission, guardianClaimNotice, hasCaregiverPermission, inviteBlockedNote, isGrantActive,
} from '@/lib/caregiver/permissions';
import {
  healthChanges, healthDefaults, healthProfileSchema, personalChanges, personalDefaults, personalDetailsSchema,
} from '@/lib/caregiver/profile';
import { inviteSchema } from '@/lib/caregiver/schemas';
import type { BloodType, DataFlag, Gender, UpdateDependentProfileBody } from '@/lib/caregiver/types';
import { clinicToday } from '@/lib/time/clinic';
import { ageFromDateOnly, dateOnlyParts, formatDateOnly, isValidDateOnly } from '@/lib/ui/date-only';
import { confirmAction } from '@/lib/ui/dialogs';

const WHITE        = '#FFFFFF';
const TEXT         = '#111827';
const GRAY         = '#6B7280';
const GRAY2        = '#6B7280';
const BORDER       = '#E5E7EB';
const BG           = '#F9FAFB';
const PURPLE       = '#7C3AED';
const PURPLE_BG    = '#F5F3FF';
const GREEN        = '#047857';
const ORANGE       = '#B45309';
const RED          = '#B91C1C';

type IoniconsName = React.ComponentProps<typeof Ionicons>['name'];
const GENDERS:     Gender[]     = ['MALE', 'FEMALE', 'OTHER'];
const BLOOD_TYPES: BloodType[]  = ['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'];

// ─── Scale ────────────────────────────────────────────────────────────────────

function useScale() {
  const { width, height } = useWindowDimensions();
  const s  = (n: number) => Math.round(n * (width  / 390));
  const sh = (n: number) => Math.round(n * (height / 844));
  return { s, sh };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const AVATAR_COLORS = ['#4F46E5','#0F766E','#B45309','#B91C1C','#6D28D9','#047857','#0369A1'];
function avatarColor(name: string) {
  let h = 0;
  for (let i = 0; i < (name?.length ?? 0); i++) h = (h * 31 + name.charCodeAt(i)) & 0xffff;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
function initials(name: string) {
  return (name ?? '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
}
function calcAge(dob: string | null | undefined) {
  const age = ageFromDateOnly(dob);
  return age === null ? '—' : `${age} yrs`;
}
function capitalize(s: string | null | undefined) {
  if (!s) return '—';
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}
function healthColors(status: string | null) {
  if (status === 'STABLE')   return { bg: '#D1FAE5', text: GREEN };
  if (status === 'MONITOR')  return { bg: '#FEF3C7', text: ORANGE };
  if (status === 'CRITICAL') return { bg: '#FEE2E2', text: RED };
  return { bg: '#F3F4F6', text: GRAY };
}
function dotColor(status: string | null) {
  if (status === 'STABLE')   return GREEN;
  if (status === 'MONITOR')  return ORANGE;
  if (status === 'CRITICAL') return RED;
  return GRAY2;
}
function accessColors(level: string) {
  if (level === 'FULL_ACCESS') return { bg: '#D1FAE5', text: GREEN };
  if (level === 'VIEW_ONLY')   return { bg: PURPLE_BG, text: PURPLE };
  if (level === 'EDIT_ONLY')   return { bg: '#FEF3C7', text: ORANGE };
  return { bg: '#F3F4F6', text: GRAY };
}
function accessLabel(level: string) {
  if (level === 'FULL_ACCESS') return 'Full Access';
  if (level === 'VIEW_ONLY')   return 'View Only';
  if (level === 'EDIT_ONLY')   return 'Edit Only';
  if (level === 'CUSTOM')      return 'Custom';
  return level;
}
// ─── Field components (module scope so inputs keep focus and state across re-renders) ─────────────

function Card({ title, onEdit, children }: { title: string; onEdit?: () => void; children: React.ReactNode }) {
  const { s } = useScale();
  return (
    <View style={[styles.card, { borderRadius: s(14), padding: s(14), marginBottom: s(12), gap: s(10) }]}>
      <View style={[styles.cardHeader, { gap: s(8) }]}>
        <Text style={[styles.cardTitle, { fontSize: s(14), flexShrink: 1 }]} accessibilityRole="header" numberOfLines={1}>{title}</Text>
        {onEdit && (
          <TouchableOpacity
            style={[styles.editBtn, { borderRadius: s(8), paddingHorizontal: s(10), paddingVertical: s(5), gap: s(4) }]}
            onPress={onEdit}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={`Edit ${title.toLowerCase()}`}
          >
            <Ionicons name="pencil-outline" size={s(13)} color={PURPLE} importantForAccessibility="no" />
            <Text style={[styles.editBtnText, { fontSize: s(12) }]}>Edit</Text>
          </TouchableOpacity>
        )}
      </View>
      {children}
    </View>
  );
}

function MInput({ value, onChange, placeholder, keyboardType, label, error, autoCapitalize = 'none' }: {
  value: string; onChange: (v: string) => void; placeholder?: string; keyboardType?: any;
  /** Spoken name of the field. */
  label?: string; error?: string; autoCapitalize?: 'none' | 'words';
}) {
  const { s } = useScale();
  return (
    <View>
      <TextInput
        style={[styles.input, { fontSize: s(14), borderRadius: s(10), paddingHorizontal: s(12), paddingVertical: s(10) }, !!error && { borderColor: RED }]}
        value={value} onChangeText={onChange} placeholder={placeholder}
        placeholderTextColor={GRAY2} keyboardType={keyboardType} autoCapitalize={autoCapitalize}
        accessibilityLabel={label}
        accessibilityHint={error || undefined}
      />
      {error ? <Text style={[styles.errorText, { fontSize: s(11), marginTop: s(3) }]} accessibilityLiveRegion="polite">{error}</Text> : null}
    </View>
  );
}

function MLabel({ text, required }: { text: string; required?: boolean }) {
  const { s } = useScale();
  return <Text style={[styles.label, { fontSize: s(13), marginBottom: s(4) }]}>{text}{required && <Text style={{ color: RED }}> *</Text>}</Text>;
}

function MChipRow<T extends string>({ options, value, onChange, label }: {
  options: { value: T; label: string }[]; value: T | ''; onChange: (v: T) => void; label: string;
}) {
  const { s } = useScale();
  return (
    <View style={[styles.chipRow, { gap: s(7) }]} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map(o => (
        <TouchableOpacity key={o.value}
          style={[styles.chip, { borderRadius: s(8), paddingHorizontal: s(11), paddingVertical: s(7) }, value === o.value && styles.chipActive]}
          onPress={() => onChange(o.value)} activeOpacity={0.7}
          accessibilityRole="radio"
          accessibilityLabel={`${label}: ${o.label}`}
          accessibilityState={{ selected: value === o.value, checked: value === o.value }}
        >
          <Text style={[styles.chipText, { fontSize: s(12) }, value === o.value && styles.chipTextActive]}>{o.label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

function MTagInput({ tags, onAdd, onRemove, placeholder, label }: {
  tags: string[]; onAdd: (t: string) => void; onRemove: (i: number) => void; placeholder?: string; label: string;
}) {
  const { s } = useScale();
  const [text, setText] = useState('');
  function add() { const t = text.trim(); if (t && !tags.includes(t)) { onAdd(t); setText(''); } }
  return (
    <View style={{ gap: s(7) }}>
      <View style={[styles.chipRow, { gap: s(6) }]}>
        {tags.map((t, i) => (
          <View key={`${t}-${i}`} style={[styles.tagChip, { borderRadius: s(12), paddingHorizontal: s(8), paddingVertical: s(4), gap: s(5) }]}>
            <Text style={[styles.tagChipText, { fontSize: s(11), flexShrink: 1 }]}>{t}</Text>
            <TouchableOpacity onPress={() => onRemove(i)} hitSlop={{ top:6,right:6,bottom:6,left:6 }} accessibilityRole="button" accessibilityLabel={`Remove ${t}`}>
              <Ionicons name="close" size={s(11)} color={PURPLE} importantForAccessibility="no" />
            </TouchableOpacity>
          </View>
        ))}
      </View>
      <View style={[styles.tagInputRow, { gap: s(7) }]}>
        <TextInput
          style={[styles.tagInput, { flex:1, fontSize:s(13), borderRadius:s(9), paddingHorizontal:s(11), paddingVertical:s(9) }]}
          value={text} onChangeText={setText} placeholder={placeholder ?? 'Type and press Add…'}
          placeholderTextColor={GRAY2} onSubmitEditing={add} returnKeyType="done" autoCapitalize="words"
          blurOnSubmit={false}
          accessibilityLabel={`Add to ${label.toLowerCase()}`}
        />
        <TouchableOpacity
          style={[styles.tagAddBtn, { borderRadius:s(9), paddingHorizontal:s(12), paddingVertical:s(9) }]}
          onPress={add} activeOpacity={0.7}
          accessibilityRole="button" accessibilityLabel={`Add to ${label.toLowerCase()}`}
        >
          <Text style={[styles.tagAddBtnText, { fontSize:s(13) }]}>Add</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function MPermSwitch({ label, value, onChange, disabled = false, note }: {
  label: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean; note?: string;
}) {
  const { s } = useScale();
  return (
    <TouchableOpacity
      style={[styles.permRow, { paddingVertical: s(10) }]}
      onPress={() => onChange(!value)}
      disabled={disabled}
      activeOpacity={0.7}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      accessibilityHint={note}
    >
      <View style={{ flex: 1 }}>
        <Text style={[styles.permLabel, { fontSize: s(13) }]}>{label}</Text>
        {note ? <Text style={[styles.noneText, { fontSize: s(11) }]}>{note}</Text> : null}
      </View>
      <View style={[styles.toggle, { width: s(38), height: s(21), borderRadius: s(11) }, value && styles.toggleOn]}>
        <View style={[styles.toggleThumb, { width: s(17), height: s(17), borderRadius: s(9) }, value && styles.toggleThumbOn]} />
      </View>
    </TouchableOpacity>
  );
}

function SaveRow({ onSave, onCancel, saving, submitText = 'Save' }: {
  onSave: () => void; onCancel: () => void; saving: boolean; submitText?: string;
}) {
  const { s } = useScale();
  return (
    <View style={[styles.saveRow, { gap: s(10), marginTop: s(6) }]}>
      <TouchableOpacity
        style={[styles.cancelBtn, { borderRadius: s(10), paddingHorizontal: s(16), paddingVertical: s(11), flex: 1 }]}
        onPress={onCancel} activeOpacity={0.7} disabled={saving}
        accessibilityRole="button"
        accessibilityState={{ disabled: saving }}
      >
        <Text style={[styles.cancelBtnText, { fontSize: s(14) }]}>Cancel</Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={[styles.saveBtn, { borderRadius: s(10), paddingHorizontal: s(16), paddingVertical: s(11), flex: 1 }, saving && { opacity: 0.5 }]}
        onPress={onSave} disabled={saving} activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={submitText}
        accessibilityState={{ disabled: saving, busy: saving }}
      >
        {saving
          ? <ActivityIndicator size="small" color={WHITE} />
          : <Text style={[styles.saveBtnText, { fontSize: s(14) }]}>{submitText}</Text>
        }
      </TouchableOpacity>
    </View>
  );
}

function ErrorBanner({ message }: { message: string }) {
  const { s } = useScale();
  return (
    <View
      style={[styles.errBanner, { borderRadius: s(10), padding: s(12), gap: s(7), marginBottom: s(12) }]}
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
    >
      <Ionicons name="alert-circle-outline" size={s(14)} color={RED} importantForAccessibility="no" />
      <Text style={[styles.errBannerText, { fontSize: s(12) }]}>{message}</Text>
    </View>
  );
}

/** V72: the caregiver's guardian claim is waiting for an administrator, or was rejected. */
function GuardianBanner({ tone, title, text }: { tone: 'warning' | 'danger'; title: string; text: string }) {
  const { s } = useScale();
  const color = tone === 'danger' ? RED : ORANGE;
  return (
    <View
      style={[styles.guardianBanner, tone === 'danger' ? styles.guardianDanger : styles.guardianWarning,
        { borderRadius: s(10), padding: s(12), gap: s(7), marginBottom: s(12) }]}
      accessibilityRole="summary"
    >
      <Ionicons name="shield-half-outline" size={s(16)} color={color} importantForAccessibility="no" />
      <View style={{ flex: 1, gap: s(3) }}>
        <Text style={[styles.guardianTitle, { fontSize: s(13), color }]}>{title}</Text>
        <Text style={[styles.guardianText, { fontSize: s(12) }]}>{text}</Text>
      </View>
    </View>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  const { s } = useScale();
  return (
    <View style={[styles.infoRow, { gap: s(8) }]}>
      <Text style={[styles.infoLabel, { fontSize: s(12) }]} numberOfLines={1}>{label}</Text>
      <Text style={[styles.infoVal, { fontSize: s(13), flex: 1.5, textAlign: 'right' }]} numberOfLines={2}>{value}</Text>
    </View>
  );
}

export type ProxyRecordKey = 'schedule' | 'medications' | 'documents' | 'health-summary';

// Record screens reachable from this profile; `flag` is the permission the loved one must share (none: always shown).
const QUICK_ACTIONS: { key: ProxyRecordKey; label: string; icon: IoniconsName; flag?: DataFlag }[] = [
  { key: 'schedule',       label: 'View Appointments', icon: 'calendar-outline',   flag: 'canViewAppointments' },
  { key: 'medications',    label: 'View Medications',  icon: 'medical-outline',    flag: 'canViewMedications' },
  { key: 'documents',      label: 'View Lab Results',  icon: 'flask-outline',      flag: 'canViewLabResults' },
  { key: 'health-summary', label: 'Health Summary',    icon: 'heart-outline' },
];

// ─── Main ─────────────────────────────────────────────────────────────────────

export default function PatientProxyMobileProfile({
  dependent: initialDependent,
  onBack,
  onOpenRecord,
  onDependentChange,
}: {
  dependent: CaregiverDependent;
  onBack: () => void;
  /** Called with the updated grant after a successful access change, so the parent's copy stays current. */
  onDependentChange?: (dependent: CaregiverDependent) => void;
  /** Opens one of this loved one's record screens (filtered to them). */
  onOpenRecord?: (key: ProxyRecordKey) => void;
}) {
  const { s }    = useScale();
  const { user } = useCurrentUser();

  // Local copy so a successful access PATCH is reflected immediately.
  const [dependent, setDependent] = useState<CaregiverDependent>(initialDependent);
  useEffect(() => { setDependent(initialDependent); }, [initialDependent]);

  const grantActive = isGrantActive(dependent);
  const profile = useResource(
    () => fetchDependentProfile(dependent.patientSystemId), [dependent.patientSystemId],
    { enabled: grantActive, errorMessage: 'Could not load this profile.' },
  );
  const accessActive = grantActive && profile.errorStatus !== 403 && profile.errorStatus !== 404;
  const patient = accessActive ? profile.data : null;
  const loading = profile.loading;
  const fetchError = profile.error;

  const [editingPersonal, setEditingPersonal] = useState(false);
  const [editingHealth, setEditingHealth] = useState(false);
  const [editingAccess, setEditingAccess] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saveStatus, setSaveStatus] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const busy = useRef(false);

  const [pFirst, setPFirst] = useState('');
  const [pLast, setPLast] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [pDob, setPDob] = useState('');
  const [pGender, setPGender] = useState<Gender | ''>('');
  const [hBlood, setHBlood] = useState<BloodType | ''>('');
  const [hAllergies, setHAllergies] = useState<string[]>([]);
  const [hConditions, setHConditions] = useState<string[]>([]);
  const [accessDraft, setAccessDraft] = useState(() => narrowingDraftOf(initialDependent));
  const [editingInvite, setEditingInvite] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');

  function startEditingPersonal() {
    if (!patient) return;
    setSaveError(''); setSaveStatus(''); setFieldErrors({});
    const values = personalDefaults(patient);
    setPFirst(values.firstName);
    setPLast(values.lastName);
    setPPhone(values.phone);
    setPDob(values.dateOfBirth);
    setPGender(values.gender);
    setEditingPersonal(true);
  }
  function startEditingHealth() {
    if (!patient) return;
    setSaveError(''); setSaveStatus(''); setFieldErrors({});
    const values = healthDefaults(patient);
    setHBlood(values.bloodType);
    setHAllergies(values.allergies);
    setHConditions(values.chronicConditions);
    setEditingHealth(true);
  }
  function startEditingAccess() {
    setSaveError(''); setSaveStatus(''); setFieldErrors({});
    setAccessDraft(narrowingDraftOf(dependent));
    setEditingAccess(true);
  }

  async function saveProfile(body: UpdateDependentProfileBody, onSaved: () => void, label: string) {
    if (busy.current) return;
    if (!Object.keys(body).length) {
      onSaved();
      return;
    }
    busy.current = true;
    setSaving(true);
    setSaveError('');
    setSaveStatus('');
    try {
      const updated = await updateDependentProfile(dependent.patientSystemId, body);
      profile.setData(updated);
      onSaved();
      setSaveStatus(label + ' saved.');
    } catch (err) {
      setSaveError(caregiverSaveErrorMessage(err, 'Could not save ' + label.toLowerCase() + '.'));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  function savePersonal() {
    if (!patient || !canEditPersonal) return;
    const result = personalDetailsSchema(personalDefaults(patient)).safeParse({
      firstName: pFirst, lastName: pLast, phone: pPhone, dateOfBirth: pDob.trim(), gender: pGender,
    });
    setFieldErrors(result.success ? {} : Object.fromEntries(result.error.issues.map(issue => [String(issue.path[0]), issue.message])));
    if (!result.success) return;
    void saveProfile(personalChanges(result.data, patient), () => setEditingPersonal(false), 'Personal details');
  }

  function saveHealth() {
    if (!patient || !canEditHealth) return;
    const result = healthProfileSchema.safeParse({
      bloodType: hBlood, allergies: hAllergies, chronicConditions: hConditions,
    });
    setFieldErrors(result.success ? {} : Object.fromEntries(result.error.issues.map(issue => [String(issue.path[0]), issue.message])));
    if (!result.success) return;
    void saveProfile(healthChanges(result.data, patient), () => setEditingHealth(false), 'Health profile');
  }

  const currentExpiry = dateOnlyParts(dependent.expiresAt) ? (dependent.expiresAt ?? '').slice(0, 10) : null;

  async function saveAccess() {
    if (!accessActive || busy.current) return;
    const expiry = accessDraft.expiresOn.trim();
    const error = expiry && !isValidDateOnly(expiry)
      ? 'Use a real date as YYYY-MM-DD'
      : narrowingExpiryError(dependent.expiresAt, expiry, clinicToday(), firstName);
    setFieldErrors(error ? { expires: error } : {});
    if (error) return;

    const plan = planNarrowing(dependent, { ...accessDraft, expiresOn: expiry });
    if (!plan.changed) { setEditingAccess(false); return; }
    busy.current = true;
    setSaving(true);
    setSaveError('');
    setSaveStatus('');
    try {
      const confirmed = await confirmAction('Reduce your access?', plan.removed.join('\n'), 'Reduce access');
      if (!confirmed) return;
      const updated = await narrowDependentAccess(dependent.accessId, plan.body);
      setDependent(updated);
      onDependentChange?.(updated);
      setEditingAccess(false);
      setSaveStatus('Access settings saved.');
    } catch (err) {
      setSaveError(caregiverSaveErrorMessage(err, 'Could not save access settings.'));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  async function saveInvitation() {
    if (!accessActive || !dependent.canInvite || busy.current) return;
    const result = inviteSchema.safeParse({ email: inviteEmail });
    if (!result.success) {
      setFieldErrors({ inviteEmail: result.error.issues[0].message });
      return;
    }
    busy.current = true;
    setSaving(true);
    setSaveError('');
    setSaveStatus('');
    setFieldErrors({});
    try {
      const updated = await inviteDependent(dependent.accessId, result.data.email);
      setDependent(updated);
      onDependentChange?.(updated);
      setEditingInvite(false);
      setSaveStatus('Invitation requested. Your loved one can check their inbox for the sign-in link.');
    } catch (err) {
      setSaveError(caregiverSaveErrorMessage(err, 'Could not send the invitation.'));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const name       = patient ? `${patient.firstName} ${patient.lastName}`.trim() : dependent.patientName ?? 'Unknown Patient';
  const firstName  = (patient?.firstName ?? dependent.patientName?.split(' ')[0] ?? '').trim() || 'the patient';
  const guardian   = guardianClaimNotice(dependent, firstName);
  const dob        = patient ? patient.dateOfBirth : dependent.patientDateOfBirth;
  const gender     = patient ? patient.gender : dependent.patientGender;
  const email      = patient?.email ?? dependent.patientEmail;
  const phone      = patient?.phone;
  const createdAt  = patient?.createdAt;
  const memberSince = dateOnlyParts(createdAt) ? String(dateOnlyParts(createdAt)!.y) : '—';

  const recordsShared = accessActive && hasCaregiverPermission(dependent, 'RECORDS');
  const status = recordsShared ? patient?.healthStatus ?? dependent.patientHealthStatus ?? null : null;
  const bloodType = recordsShared ? patient ? patient.bloodType : dependent.patientBloodType : null;
  const allergies = recordsShared ? parseList(patient?.allergies) : [];
  const conditions = recordsShared ? parseList(patient?.chronicConditions) : [];
  const canEditProfile = accessActive && hasCaregiverPermission(dependent, 'MANAGE_PROFILE');
  const canEditPersonal = canEditProfile && !!patient;
  const canEditHealth = canEditProfile && !!patient && recordsShared;
  const allowedLevels = narrowingLevels(narrowingDraftOf(dependent).level);
  const keepableFlags = keepableDataFlags(dependent);

  const authorizedBy = !dependent.authorizedBySystemId ? '—'
    : user && dependent.authorizedBySystemId === user.system_id ? 'You'
    : dependent.authorizedBySystemId === dependent.patientSystemId ? name
    : 'Another account';

  const sc = recordsShared ? healthColors(status) : healthColors(null);
  const dc = dotColor(recordsShared ? status : null);
  const lc = accessColors(dependent.accessLevel);
  const statusLabel = recordsShared ? capitalize(status) : 'Not shared';

  if (!accessActive) {
    return (
      <View style={{ padding: s(16), gap: s(12) }}>
        <ErrorBanner message="This profile is no longer available with your caregiver access." />
        <TouchableOpacity accessibilityRole="button" onPress={onBack}>
          <Text style={styles.backText}>Back to dashboard</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={{ padding: s(14), paddingBottom: s(24) }}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
    >
      {/* Back header */}
      <View style={[styles.backHeader, { marginBottom: s(14), gap: s(8) }]}>
        <TouchableOpacity style={[styles.backBtn, { gap: s(5), width: s(64) }]} onPress={onBack} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel="Back to dashboard">
          <Ionicons name="arrow-back-outline" size={s(18)} color={PURPLE} importantForAccessibility="no" />
          <Text style={[styles.backText, { fontSize: s(14) }]}>Back</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { fontSize: s(16), flexShrink: 1 }]} accessibilityRole="header" numberOfLines={1}>Patient Profile</Text>
        <View style={{ width: s(64) }} />
      </View>

      {fetchError ? (
        <View style={{ gap: s(6), marginBottom: s(10) }}>
          <ErrorBanner message={fetchError} />
          <TouchableOpacity accessibilityRole="button" onPress={profile.refetch} disabled={profile.refreshing}>
            <Text style={styles.backText}>Retry loading this profile</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {guardian ? <GuardianBanner {...guardian} /> : null}
      {saveError ? <ErrorBanner message={saveError} /> : null}
      {saveStatus ? <Text accessibilityLiveRegion="polite" style={styles.saveStatus}>{saveStatus}</Text> : null}

      {/* Message the care team (or why not yet) */}
      <View style={{ marginBottom: s(12) }}>
        <MobileMessageCareTeamButton dependent={dependent} />
      </View>

      {/* Hero */}
      <View style={[styles.card, { borderRadius: s(14), padding: s(14), marginBottom: s(12) }]}>
        <View style={[styles.heroRow, { gap: s(12) }]}>
          <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            <View style={{ width: s(68), height: s(68), borderRadius: s(34), backgroundColor: avatarColor(name), alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: WHITE, fontSize: s(20), fontWeight: '700' }}>{initials(name)}</Text>
            </View>
            <View style={{ width: s(11), height: s(11), borderRadius: s(6), backgroundColor: dc, borderWidth: 2, borderColor: WHITE, position: 'absolute', bottom: s(2), right: s(2) }} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: s(3) }}>
            <View style={[styles.heroTopRow, { gap: s(6) }]}>
              <Text style={[styles.heroName, { fontSize: s(17) }]} numberOfLines={1} accessibilityRole="header">{name}</Text>
              <View
                style={[styles.healthPill, { backgroundColor: sc.bg, borderRadius: s(12), paddingHorizontal: s(8), paddingVertical: s(3) }]}
                accessible
                accessibilityLabel={`Health status: ${statusLabel}`}
              >
                <Text style={{ fontSize: s(11), fontWeight: '600', color: sc.text }}>{statusLabel}</Text>
              </View>
            </View>
            <Text style={[styles.heroRel, { fontSize: s(12) }]} numberOfLines={1}>{capitalize(dependent.relationship)}</Text>
            {loading
              ? <ActivityIndicator size="small" color={PURPLE} style={{ marginTop: s(4) }} accessibilityLabel="Loading details" />
              : <View style={{ gap: s(2), marginTop: s(2) }}>
                  {email ? <View style={[styles.metaRow, { gap: s(4) }]}><Ionicons name="mail-outline" size={s(11)} color={GRAY} importantForAccessibility="no" /><Text style={[styles.metaText, { fontSize: s(11) }]} numberOfLines={1}>{email}</Text></View> : null}
                  {phone ? <View style={[styles.metaRow, { gap: s(4) }]}><Ionicons name="call-outline" size={s(11)} color={GRAY} importantForAccessibility="no" /><Text style={[styles.metaText, { fontSize: s(11) }]} numberOfLines={1}>{phone}</Text></View> : null}
                </View>
            }
          </View>
        </View>
      </View>

      {/* Overview 2×2 */}
      <View style={[styles.card, { borderRadius: s(14), padding: s(12), marginBottom: s(12) }]}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: s(8) }}>
          {[
            { label: 'Age',          value: calcAge(dob)       },
            { label: 'Gender',       value: capitalize(gender)  },
            { label: 'Blood Type',   value: recordsShared ? bloodType ?? '—' : 'Not shared' },
            { label: 'Member Since', value: memberSince },
          ].map(t => (
            <View key={t.label} style={[styles.overviewTile, { flex: 1, minWidth: '45%', borderRadius: s(10), padding: s(10) }]} accessible accessibilityLabel={`${t.label}: ${t.value}`}>
              <Text style={[styles.overviewLabel, { fontSize: s(10) }]} numberOfLines={1}>{t.label}</Text>
              <Text style={[styles.overviewValue, { fontSize: s(15) }]} numberOfLines={1}>{t.value}</Text>
            </View>
          ))}
        </View>
      </View>

      {/* ── Personal Details ── */}
      <Card title="Personal Details" onEdit={canEditPersonal && !editingPersonal ? startEditingPersonal : undefined}>
        {editingPersonal && canEditPersonal ? (
          <View style={{ gap: s(10) }}>
            <View style={{ flexDirection: 'row', gap: s(10) }}>
              <View style={{ flex: 1 }}>
                <MLabel text="First Name" required />
                <MInput value={pFirst} onChange={setPFirst} placeholder="First name" label="First name" error={fieldErrors.firstName} autoCapitalize="words" />
              </View>
              <View style={{ flex: 1 }}>
                <MLabel text="Last Name" required />
                <MInput value={pLast} onChange={setPLast} placeholder="Last name" label="Last name" error={fieldErrors.lastName} autoCapitalize="words" />
              </View>
            </View>
            <MLabel text="Phone" />
            <MInput value={pPhone} onChange={setPPhone} placeholder="+263…" keyboardType="phone-pad" label="Phone" error={fieldErrors.phone} />
            <MLabel text="Date of birth" />
            <MInput value={pDob} onChange={setPDob} placeholder="YYYY-MM-DD" label="Date of birth, YYYY-MM-DD" error={fieldErrors.dateOfBirth} />
            <MLabel text="Gender" />
            <MChipRow<Gender | ''> label="Gender" value={pGender} onChange={setPGender} options={[
              { value: '', label: 'Not known' }, ...GENDERS.map(value => ({ value, label: capitalize(value) })),
            ]} />
            <SaveRow onSave={savePersonal} onCancel={() => { setFieldErrors({}); setEditingPersonal(false); }} saving={saving} />
          </View>
        ) : (
          <View style={{ gap: s(8) }}>
            {[
              { label: 'Full Name',    value: name        },
              { label: 'Email',        value: email ?? '—' },
              { label: 'Phone',        value: phone ?? '—' },
              { label: 'Member Since', value: memberSince },
            ].map((row, i, arr) => (
              <View key={row.label}>
                <InfoRow label={row.label} value={row.value} />
                {i < arr.length - 1 && <View style={[styles.sep, { marginTop: s(8) }]} />}
              </View>
            ))}
          </View>
        )}
      </Card>

      {/* ── Health Profile ── */}
      <Card title="Health Profile" onEdit={canEditHealth && !editingHealth ? startEditingHealth : undefined}>
        {editingHealth && canEditHealth ? (
          <View style={{ gap: s(12) }}>
            <View>
              <MLabel text="Blood type" />
              <MChipRow<BloodType | ''> label="Blood type" value={hBlood} onChange={setHBlood} options={[
                { value: '', label: 'Not known' }, ...BLOOD_TYPES.map(value => ({ value, label: value })),
              ]} />
              {fieldErrors.bloodType ? <Text accessibilityRole="alert" style={styles.errorText}>{fieldErrors.bloodType}</Text> : null}
            </View>
            <View>
              <MLabel text="Known Allergies" />
              <MTagInput label="Known allergies" tags={hAllergies} onAdd={t=>setHAllergies(a=>[...a,t])} onRemove={i=>setHAllergies(a=>a.filter((_,idx)=>idx!==i))} placeholder="e.g. Penicillin…" />
              {fieldErrors.allergies ? <Text accessibilityRole="alert" style={styles.errorText}>{fieldErrors.allergies}</Text> : null}
            </View>
            <View>
              <MLabel text="Chronic Conditions" />
              <MTagInput label="Chronic conditions" tags={hConditions} onAdd={t=>setHConditions(c=>[...c,t])} onRemove={i=>setHConditions(c=>c.filter((_,idx)=>idx!==i))} placeholder="e.g. Hypertension…" />
              {fieldErrors.chronicConditions ? <Text accessibilityRole="alert" style={styles.errorText}>{fieldErrors.chronicConditions}</Text> : null}
            </View>
            <SaveRow onSave={saveHealth} onCancel={() => { setFieldErrors({}); setEditingHealth(false); }} saving={saving} />
          </View>
        ) : !recordsShared || !patient ? (
          <Text style={[styles.noneText, { fontSize: s(12) }]}>
            {loading ? 'Loading…' : recordsShared ? 'Health details could not be loaded.' : `${firstName}'s health details are not shared with you.`}
          </Text>
        ) : (
          <View style={{ gap: s(10) }}>
            <View style={[styles.metaRow, { gap: s(6) }]}>
              <Ionicons name="heart-outline" size={s(15)} color={dc} importantForAccessibility="no" />
              <Text style={{ fontSize: s(13), fontWeight: '600', color: dc }}>{capitalize(status)}</Text>
            </View>
            <View style={styles.sep} />
            <Text style={[styles.subLabel, { fontSize: s(11) }]}>Known Allergies</Text>
            {allergies.length > 0
              ? <View style={[styles.chipRow, { gap: s(6) }]}>{allergies.map(a=><View key={a} style={[styles.allergyChip,{borderRadius:s(12),paddingHorizontal:s(8),paddingVertical:s(4)}]}><Text style={{fontSize:s(11),fontWeight:'600',color:PURPLE}}>{a}</Text></View>)}</View>
              : <Text style={[styles.noneText,{fontSize:s(12)}]}>None recorded</Text>
            }
            <View style={styles.sep} />
            <Text style={[styles.subLabel, { fontSize: s(11) }]}>Chronic Conditions</Text>
            {conditions.length > 0
              ? <View style={[styles.chipRow, { gap: s(6) }]}>{conditions.map(c=><View key={c} style={[styles.condChip,{borderRadius:s(12),paddingHorizontal:s(8),paddingVertical:s(4)}]}><Text style={{fontSize:s(11),fontWeight:'600',color:ORANGE}}>{c}</Text></View>)}</View>
              : <Text style={[styles.noneText,{fontSize:s(12)}]}>None recorded</Text>
            }
          </View>
        )}
      </Card>

      {dependent.managed && dependent.canInvite && (
        <Card title="Invite your loved one to sign in">
          {editingInvite ? (
            <View style={{ gap: s(10) }}>
              <MLabel text="Email address" required />
              <MInput value={inviteEmail} onChange={setInviteEmail} keyboardType="email-address"
                label="Invitation email address" error={fieldErrors.inviteEmail} placeholder="you@example.com" />
              <SaveRow onSave={saveInvitation} onCancel={() => setEditingInvite(false)} saving={saving} submitText="Send invitation" />
            </View>
          ) : (
            <TouchableOpacity accessibilityRole="button" onPress={() => {
              setInviteEmail(dependent.patientEmail ?? '');
              setSaveError('');
              setSaveStatus('');
              setFieldErrors({});
              setEditingInvite(true);
            }}>
              <Text style={styles.backText}>{dependent.patientEmail ? 'Send another invitation' : 'Send a sign-in invitation'}</Text>
            </TouchableOpacity>
          )}
        </Card>
      )}

      {inviteBlockedNote(dependent, firstName) ? (
        <Card title="Signing in">
          <Text style={[styles.noneText, { fontSize: s(12) }]}>{inviteBlockedNote(dependent, firstName)}</Text>
        </Card>
      ) : null}

      {/* ── Proxy Access ── */}
      <Card title="Your Access" onEdit={accessActive && !editingAccess ? startEditingAccess : undefined}>
        {editingAccess ? (
          <View style={{ gap: s(12) }}>
            <Text style={[styles.hint, { fontSize: s(11) }]}>
              You can reduce your own access here. Only {firstName} can give you more.
            </Text>
            <View>
              <MLabel text="Access Level" required />
              <View style={{ gap: s(8) }} accessibilityRole="radiogroup" accessibilityLabel="Access level">
                {ACCESS_LEVEL_OPTIONS.filter(option => allowedLevels.includes(option.value)).map(opt => {
                  const selected = accessDraft.level === opt.value;
                  return (
                    <TouchableOpacity
                      key={opt.value}
                      onPress={() => setAccessDraft(previous => ({ ...previous, level: opt.value }))}
                      activeOpacity={0.7}
                      accessibilityRole="radio"
                      accessibilityLabel={opt.label}
                      accessibilityState={{ checked: selected, selected }}
                      style={[styles.accessCard, { borderRadius: s(12), padding: s(12), gap: s(8) },
                        selected && { borderColor: PURPLE, backgroundColor: PURPLE_BG }]}
                    >
                      <View style={[styles.accessRadio, { width: s(18), height: s(18), borderRadius: s(9), borderColor: selected ? PURPLE : BORDER }]}>
                        {selected ? <View style={[styles.accessRadioDot, { width: s(8), height: s(8), borderRadius: s(4), backgroundColor: PURPLE }]} /> : null}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.accessCardLabel, { fontSize: s(13) }]}>{opt.label}</Text>
                        <Text style={[styles.accessCardSub, { fontSize: s(11) }]}>{opt.description}</Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View style={[styles.permBox, { borderRadius: s(12), padding: s(12) }]}>
              <Text style={[styles.permBoxTitle, { fontSize: s(13) }]} accessibilityRole="header">Permissions</Text>
              {PERMISSION_OPTIONS.map(option => {
                const lock = lockedBy(accessDraft.level, option.flag, accessDraft.flags);
                const heldByManage = isLockedByManage(accessDraft.level, option.flag, accessDraft.flags);
                return (
                  <MPermSwitch
                    key={option.flag}
                    label={option.label}
                    note={heldByManage ? VIEW_HELD_BY_MANAGE_NOTE
                      : lock === 'on' ? 'Included in Full access.'
                        : lock === 'off' ? 'Not available with View only.'
                          : !keepableFlags[option.flag] ? 'Only the patient can give you this.' : undefined}
                    value={lock ? lock === 'on' : accessDraft.flags[option.flag] && keepableFlags[option.flag]}
                    disabled={!!lock || !keepableFlags[option.flag]}
                    onChange={value => setAccessDraft(previous => ({
                      ...previous, flags: { ...previous.flags, [option.flag]: value },
                    }))}
                  />
                );
              })}
              {COMM_FLAGS.filter(flag => dependent[flag]).map(flag => (
                <MPermSwitch
                  key={flag}
                  label={COMM_LABELS[flag]}
                  value={accessDraft.comm[flag]}
                  onChange={value => setAccessDraft(previous => ({
                    ...previous, comm: { ...previous.comm, [flag]: value },
                  }))}
                />
              ))}
            </View>

            <View>
              <MLabel text="Access End Date (optional)" />
              <MInput
                value={accessDraft.expiresOn}
                onChange={value => setAccessDraft(previous => ({ ...previous, expiresOn: value }))}
                placeholder="YYYY-MM-DD"
                label="Access end date, YYYY-MM-DD, optional"
                error={fieldErrors.expires}
               
              />
              <Text style={[styles.hint, { fontSize: s(11), marginTop: s(3) }]}>
                {currentExpiry
                  ? `Currently ends ${formatDateOnly(currentExpiry)}. Enter an earlier date to shorten access.`
                  : 'Your access has no end date. Enter a date to end it then, or leave blank to keep it open.'}
              </Text>
            </View>

            <SaveRow onSave={saveAccess} onCancel={() => { setFieldErrors({}); setEditingAccess(false); }} saving={saving} />
          </View>
        ) : (
          <View style={{ gap: s(8) }}>
            {[
              { label: 'Relationship',   value: capitalize(dependent.relationship) },
              { label: 'Authorized On',  value: formatDateOnly(dependent.authorizedDate) },
              { label: 'Expires',        value: dependent.expiresAt ? formatDateOnly(dependent.expiresAt) : 'No expiry' },
              { label: 'Authorized By',  value: authorizedBy },
            ].map((row, i, arr) => (
              <View key={row.label}>
                <InfoRow label={row.label} value={row.value} />
                {i < arr.length - 1 && <View style={[styles.sep, { marginTop: s(8) }]} />}
              </View>
            ))}
            <View style={styles.sep} />
            <View style={[styles.infoRow, { gap: s(8) }]}>
              <Text style={[styles.infoLabel, { fontSize: s(12) }]}>Access Level</Text>
              <View style={[styles.badge, { backgroundColor: lc.bg, borderRadius: s(12), paddingHorizontal: s(8), paddingVertical: s(4) }]}>
                <Text style={{ fontSize: s(12), fontWeight: '600', color: lc.text }}>{accessLabel(dependent.accessLevel)}</Text>
              </View>
            </View>
            <View style={[styles.sep, { marginVertical: s(2) }]} />
            <Text style={[styles.subLabel, { fontSize: s(11) }]}>Permissions</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: s(6) }}>
              {PERMISSION_OPTIONS.map(p => {
                const granted = effectivePermission(dependent, p.flag);
                return (
                  <View
                    key={p.flag}
                    style={{ width: '30%', alignItems: 'center', gap: s(4), padding: s(7), backgroundColor: BG, borderRadius: s(10), borderWidth: 1, borderColor: BORDER }}
                    accessible
                    accessibilityLabel={`${p.label}: ${granted ? 'allowed' : 'not allowed'}`}
                  >
                    <View style={{ width: s(26), height: s(26), borderRadius: s(13), backgroundColor: granted ? '#D1FAE5' : '#F3F4F6', alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name={granted ? 'checkmark-circle' : 'close-circle'} size={s(13)} color={granted ? GREEN : GRAY2} />
                    </View>
                    <Text style={{ fontSize: s(9), color: TEXT, fontWeight: '500', textAlign: 'center' }} numberOfLines={2}>{p.label}</Text>
                  </View>
                );
              })}
            </View>
          </View>
        )}
      </Card>

      {/* ── Quick Actions: only the records this loved one shares ── */}
      {onOpenRecord && (
        <Card title="Quick Actions">
          <View style={{ gap: s(8) }}>
            {QUICK_ACTIONS.filter(a => a.flag ? effectivePermission(dependent, a.flag) : hasCaregiverPermission(dependent, 'RECORDS')).map(a => (
              <TouchableOpacity
                key={a.key}
                style={[styles.quickBtn, { borderRadius: s(10), paddingHorizontal: s(12), paddingVertical: s(10), gap: s(10) }]}
                onPress={() => onOpenRecord(a.key)}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={`${a.label} for ${name}`}
              >
                <Ionicons name={a.icon} size={s(16)} color={PURPLE} importantForAccessibility="no" />
                <Text style={[styles.quickBtnText, { fontSize: s(13) }]} numberOfLines={1}>{a.label}</Text>
                <Ionicons name="chevron-forward" size={s(14)} color={GRAY2} importantForAccessibility="no" />
              </TouchableOpacity>
            ))}
          </View>
        </Card>
      )}

    </ScrollView>
    </KeyboardAvoidingView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: BG },

  backHeader:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  backBtn:     { flexDirection: 'row', alignItems: 'center' },
  backText:    { color: PURPLE, fontWeight: '500' },
  headerTitle: { fontWeight: '700', color: TEXT },

  saveStatus:    { color: GREEN, marginBottom: 12 },
  errBanner:     { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FEE2E2', borderWidth: 1, borderColor: '#FECACA' },
  errBannerText: { color: RED, flex: 1 },
  guardianBanner:  { flexDirection: 'row', alignItems: 'flex-start', borderWidth: 1 },
  guardianWarning: { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' },
  guardianDanger:  { backgroundColor: '#FEE2E2', borderColor: '#FECACA' },
  guardianTitle:   { fontWeight: '700' },
  guardianText:    { color: '#374151', lineHeight: 17 },

  card:       { backgroundColor: WHITE, borderWidth: 1, borderColor: BORDER },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardTitle:  { fontWeight: '700', color: TEXT },
  editBtn:    { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: BORDER },
  editBtnText:{ color: PURPLE, fontWeight: '600' },

  heroRow:    { flexDirection: 'row', alignItems: 'flex-start' },
  heroTopRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  heroName:   { fontWeight: '700', color: TEXT, flex: 1 },
  heroRel:    { color: PURPLE, fontWeight: '500' },
  healthPill: {},
  metaRow:    { flexDirection: 'row', alignItems: 'center' },
  metaText:   { color: GRAY, flex: 1 },

  overviewTile:  { backgroundColor: BG, gap: 3 },
  overviewLabel: { color: GRAY2, fontWeight: '500' },
  overviewValue: { fontWeight: '700', color: TEXT },

  sep:      { height: StyleSheet.hairlineWidth, backgroundColor: BORDER },
  subLabel: { fontWeight: '600', color: GRAY, textTransform: 'uppercase', letterSpacing: 0.5 },
  noneText: { color: GRAY2, fontStyle: 'italic' },

  infoRow:   { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  infoLabel: { color: GRAY, fontWeight: '500', flex: 1 },
  infoVal:   { color: TEXT, fontWeight: '600', flexShrink: 1 },
  badge:     {},

  allergyChip: { backgroundColor: PURPLE_BG },
  condChip:    { backgroundColor: '#FEF3C7' },
  chipRow:     { flexDirection: 'row', flexWrap: 'wrap' },

  label:         { fontWeight: '600', color: TEXT },
  input:         { borderWidth: 1, borderColor: BORDER, color: TEXT, backgroundColor: WHITE } as any,
  chip:          { borderWidth: 1, borderColor: BORDER },
  chipActive:    { borderColor: PURPLE, backgroundColor: PURPLE_BG },
  chipText:      { color: GRAY, fontWeight: '500' },
  chipTextActive:{ color: PURPLE, fontWeight: '700' },
  tagChip:       { flexDirection: 'row', alignItems: 'center', backgroundColor: PURPLE_BG },
  tagChipText:   { color: PURPLE, fontWeight: '500' },
  tagInputRow:   { flexDirection: 'row' },
  tagInput:      { borderWidth: 1, borderColor: BORDER, color: TEXT } as any,
  tagAddBtn:     { borderWidth: 1, borderColor: PURPLE, backgroundColor: PURPLE_BG },
  tagAddBtnText: { color: PURPLE, fontWeight: '600' },
  hint:          { color: GRAY2 },
  errorText:     { color: RED },

  accessCard:      { flexDirection: 'row', alignItems: 'flex-start', borderWidth: 1, borderColor: BORDER, backgroundColor: WHITE },
  accessRadio:     { borderWidth: 2, borderColor: BORDER, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  accessRadioDot:  {},
  accessCardLabel: { fontWeight: '700', color: TEXT, marginBottom: 2 },
  accessCardSub:   { color: GRAY },

  permBox:      { backgroundColor: BG, borderWidth: 1, borderColor: BORDER },
  permBoxTitle: { fontWeight: '700', color: TEXT },
  permRow:      { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: BORDER },
  permLabel:    { flex: 1, color: TEXT },
  toggle:       { backgroundColor: BORDER, justifyContent: 'center', paddingHorizontal: 2 },
  toggleOn:     { backgroundColor: PURPLE },
  toggleThumb:  { backgroundColor: WHITE } as any,
  toggleThumbOn:{ alignSelf: 'flex-end' },

  saveRow:       { flexDirection: 'row', alignItems: 'center' },
  cancelBtn:     { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: BORDER, backgroundColor: WHITE },
  cancelBtnText: { color: GRAY, fontWeight: '500' },
  saveBtn:       { alignItems: 'center', justifyContent: 'center', backgroundColor: PURPLE },
  saveBtnText:   { color: WHITE, fontWeight: '700' },

  quickBtn:     { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: BORDER, backgroundColor: BG },
  quickBtnText: { flex: 1, color: TEXT, fontWeight: '600' },

});
