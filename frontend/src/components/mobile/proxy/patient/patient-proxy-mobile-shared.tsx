import { Ionicons } from '@expo/vector-icons';
import { useCallback, useMemo, useState } from 'react';
import { Modal } from '@/components/web/ui';
import { StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { ClinicalListProgress } from '@/components/mobile/shared/clinical-list-progress';
import { ErrorState } from '@/components/web/proxy/patient/proxy-states';
import type { CaregiverDependent } from '@/hooks/use-caregiver-dependents';
import { effectivePermission } from '@/lib/caregiver/permissions';
import type { DependentRecordsState } from '@/hooks/use-dependent-records';
import { tidyDoctorName, useDoctors } from '@/hooks/use-doctors';

// Shared pieces for the caregiver's per-loved-one record screens (schedule, medications, documents,
// health summary, care plans, settings). Everything is module scope so nothing remounts on re-render.

export const WHITE        = '#FFFFFF';
export const TEXT         = '#111827';
export const GRAY         = '#6B7280';
export const GRAY2        = '#6B7280';
export const BORDER       = '#E5E7EB';
export const BG           = '#F9FAFB';
export const PURPLE       = '#7C3AED';
export const PURPLE_BG    = '#F5F3FF';
export const PURPLE_LIGHT = '#EDE9FE';
export const GREEN        = '#047857';
export const ORANGE       = '#B45309';
export const RED          = '#B91C1C';

export type IoniconsName = React.ComponentProps<typeof Ionicons>['name'];

export function useScale() {
  const { width } = useWindowDimensions();
  const s = (n: number) => Math.round(n * (width / 390));
  return { s };
}

const AVATAR_COLORS = ['#4F46E5', '#0F766E', '#B45309', '#B91C1C', '#6D28D9', '#047857', '#0369A1'];
export function avatarColor(name: string) {
  let h = 0;
  for (let i = 0; i < (name?.length ?? 0); i++) h = (h * 31 + name.charCodeAt(i)) & 0xffff;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
export function initials(name: string | null | undefined) {
  return (name ?? '').split(' ').filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';
}
export function capitalize(s: string | null | undefined) {
  if (!s) return '—';
  const t = s.replace(/_/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
}
export function depName(dep: CaregiverDependent | null | undefined) {
  return dep?.patientName?.trim() || 'Your loved one';
}
export function depFirstName(dep: CaregiverDependent | null | undefined) {
  return dep?.patientName?.trim().split(/\s+/)[0] || 'your loved one';
}
export type ViewFlag =
  | 'canViewRecords'
  | 'canViewAppointments'
  | 'canViewMedications'
  | 'canViewLabResults'
  | 'canViewCarePlans'
  | 'canViewImaging'
  | 'canViewConsultations';

/**
 * Same rule as the backend (PatientPermission.isGrantedBy): nothing is shared while the caregiver's guardian claim
 * waits for verification (V72); otherwise FULL_ACCESS grants every view permission, else the flag must be on. The
 * dependents list only holds active grants.
 */
export function canView(dep: CaregiverDependent, flag: ViewFlag): boolean {
  return effectivePermission(dep, flag);
}

/** Why a pending caregiver sees nothing yet (V72), for the screens that would otherwise say "not shared". */
export function guardianPendingText(firstName: string): string {
  return `CareNexus is checking that you are ${firstName}'s parent or legal guardian. Until then only the profile is `
    + 'shared with you.';
}

/** Doctor display names from the shared active-doctor list (loadActiveDoctors). Null when unknown: never a raw id. */
export function useDoctorNames(): (doctorSystemId: string | null | undefined) => string | null {
  const { doctors } = useDoctors();
  const names = useMemo(
    () => new Map(doctors.map(d => [d.doctor_system_id, tidyDoctorName(d.full_name)])),
    [doctors],
  );
  return useCallback((id) => (id ? names.get(id) || null : null), [names]);
}

/** Retry or load the next page for the selected patient. */
export function CaregiverRecordProgress<T>({ records }: {
  records: DependentRecordsState<T, CaregiverDependent>;
}) {
  return records.groups.map(group => {
    if (group.status !== 'failed' && !group.hasMore) return null;
    const nextPage = () => records.loadMore(group.patientSystemId);
    return (
      <View key={group.patientSystemId}>
        {group.status === 'failed' ? (
          <ErrorState compact message={group.error ?? 'Could not load records.'} onRetry={() => records.retry(group.patientSystemId)} />
        ) : group.error ? (
          <ErrorState compact message={group.error} onRetry={nextPage} />
        ) : (
          <ClinicalListProgress hasMore={group.hasMore} loadingMore={group.loadingMore} loadMore={nextPage} countsFromLoaded={false} />
        )}
      </View>
    );
  });
}

// ─── Header ───────────────────────────────────────────────────────────────────

export function ScreenHeader({ title, sub, onBack, backLabel = 'Back' }: {
  title: string; sub?: string; onBack?: () => void; backLabel?: string;
}) {
  const { s } = useScale();
  return (
    <View style={{ marginBottom: s(14), gap: s(4) }}>
      {onBack && (
        <TouchableOpacity
          style={[styles.backBtn, { gap: s(5), paddingVertical: s(4), marginBottom: s(4) }]}
          onPress={onBack}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={backLabel}
          hitSlop={8}
        >
          <Ionicons name="arrow-back-outline" size={s(18)} color={PURPLE} importantForAccessibility="no" />
          <Text style={[styles.backText, { fontSize: s(14) }]}>Back</Text>
        </TouchableOpacity>
      )}
      <Text style={[styles.title, { fontSize: s(20) }]} accessibilityRole="header">{title}</Text>
      {sub ? <Text style={[styles.sub, { fontSize: s(12) }]}>{sub}</Text> : null}
    </View>
  );
}

// ─── Loved-one picker ─────────────────────────────────────────────────────────

export function DependentPicker({ dependents, value, onChange }: {
  dependents: CaregiverDependent[];
  value: string | null;
  onChange: (patientSystemId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = dependents.find(d => d.patientSystemId === value);
  const canSwitch = !current || dependents.length > 1;
  return (
    <>
      <TouchableOpacity
        style={styles.patientBar}
        disabled={!canSwitch}
        accessibilityRole={canSwitch ? 'button' : 'text'}
        accessibilityLabel={[`Viewing ${current ? depName(current) : 'no patient'}`, current?.patientSystemId, canSwitch && 'Switch patient'].filter(Boolean).join(', ')}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(true)}
      >
        <View style={styles.identity}>
          <Text style={styles.patientName} numberOfLines={1}>{current ? depName(current) : 'Choose a patient'}</Text>
          {current && <Text style={styles.patientMeta}>{current.patientSystemId}</Text>}
        </View>
        {canSwitch && (
          <>
            <Text style={styles.change}>Switch patient</Text>
            <Ionicons name="chevron-down" size={16} color={PURPLE} />
          </>
        )}
      </TouchableOpacity>
      <Modal open={open} title="Switch patient" onClose={() => setOpen(false)} size="sm">
        {dependents.map(dep => {
          const selected = dep.patientSystemId === value;
          return (
            <TouchableOpacity
              key={dep.accessId}
              style={[styles.patientOption, selected && styles.patientBar]}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`${depName(dep)}, ${dep.patientSystemId}, ${capitalize(dep.relationship)}`}
              onPress={() => { setOpen(false); if (!selected) onChange(dep.patientSystemId); }}
            >
              <View style={styles.identity}>
                <Text style={styles.patientName}>{depName(dep)}</Text>
                <Text style={styles.patientMeta}>{capitalize(dep.relationship)} · {dep.patientSystemId}</Text>
              </View>
              {selected && <Ionicons name="checkmark-circle" size={22} color={PURPLE} />}
            </TouchableOpacity>
          );
        })}
      </Modal>
    </>
  );
}

// ─── Filter tabs ──────────────────────────────────────────────────────────────

export function FilterTabs<T extends string>({ options, value, onChange, label }: {
  options: { key: T; label: string }[];
  value: T;
  onChange: (key: T) => void;
  label: string;
}) {
  const { s } = useScale();
  return (
    <View style={[styles.filterRow, { borderRadius: s(10), padding: s(3), marginBottom: s(12), gap: s(3) }]} accessibilityRole="tablist" accessibilityLabel={label}>
      {options.map(o => {
        const selected = value === o.key;
        return (
          <TouchableOpacity
            key={o.key}
            style={[styles.filterTab, { borderRadius: s(8), paddingVertical: s(7), paddingHorizontal: s(4) }, selected && styles.filterTabActive]}
            onPress={() => onChange(o.key)}
            activeOpacity={0.7}
            accessibilityRole="tab"
            accessibilityLabel={o.label}
            accessibilityState={{ selected }}
          >
            <Text style={[styles.filterText, { fontSize: s(12) }, selected && styles.filterTextActive]} numberOfLines={1}>{o.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// ─── Stats ────────────────────────────────────────────────────────────────────

export function StatRow({ items }: { items: { label: string; value: string; color: string; bg: string }[] }) {
  const { s } = useScale();
  return (
    <View style={{ flexDirection: 'row', gap: s(8), marginBottom: s(12) }}>
      {items.map(it => (
        <View
          key={it.label}
          style={{ flex: 1, minWidth: 0, backgroundColor: it.bg, borderRadius: s(12), paddingVertical: s(10), paddingHorizontal: s(6), alignItems: 'center' }}
          accessible
          accessibilityLabel={`${it.label}: ${it.value}`}
        >
          <Text style={{ fontSize: s(20), fontWeight: '700', color: it.color }} numberOfLines={1}>{it.value}</Text>
          <Text style={{ fontSize: s(11), fontWeight: '500', color: it.color, marginTop: s(2) }} numberOfLines={1}>{it.label}</Text>
        </View>
      ))}
    </View>
  );
}

// ─── Not shared ───────────────────────────────────────────────────────────────

/** Inline note naming the loved ones who have not shared this kind of record. */
export function NotSharedBanner({ text }: { text: string }) {
  const { s } = useScale();
  return (
    <View style={[styles.notice, { borderRadius: s(10), padding: s(10), gap: s(8), marginBottom: s(12) }]} accessible accessibilityLabel={text}>
      <Ionicons name="lock-closed-outline" size={s(14)} color={ORANGE} importantForAccessibility="no" />
      <Text style={[styles.noticeText, { fontSize: s(12) }]}>{text}</Text>
    </View>
  );
}

/** Whole-panel state when the chosen loved one (or every loved one) has not shared this kind of record. */
export function NotSharedState({ title, sub }: { title: string; sub?: string }) {
  const { s } = useScale();
  return (
    <View style={[styles.notShared, { borderRadius: s(14), padding: s(20), gap: s(8) }]} accessible accessibilityLabel={[title, sub].filter(Boolean).join('. ')}>
      <View style={{ width: s(48), height: s(48), borderRadius: s(24), backgroundColor: '#FEF3C7', alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="lock-closed-outline" size={s(22)} color={ORANGE} importantForAccessibility="no" />
      </View>
      <Text style={{ fontSize: s(14), fontWeight: '700', color: TEXT, textAlign: 'center' }}>{title}</Text>
      {sub ? <Text style={{ fontSize: s(12), color: GRAY, textAlign: 'center', lineHeight: s(17) }}>{sub}</Text> : null}
    </View>
  );
}

// ─── Section card ─────────────────────────────────────────────────────────────

export function SectionCard({ title, children }: { title?: string; children: React.ReactNode }) {
  const { s } = useScale();
  return (
    <View style={[styles.card, { borderRadius: s(14), padding: s(14), marginBottom: s(12), gap: s(10) }]}>
      {title ? <Text style={[styles.cardTitle, { fontSize: s(14) }]} accessibilityRole="header" numberOfLines={2}>{title}</Text> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  backBtn:  { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start' },
  backText: { color: PURPLE, fontWeight: '500' },
  title:    { fontWeight: '700', color: TEXT },
  sub:      { color: GRAY },

  patientBar: { flexDirection: 'row', gap: 8, minHeight: 54, paddingHorizontal: 16, paddingVertical: 9, alignItems: 'center', backgroundColor: PURPLE_BG, borderBottomWidth: 1, borderBottomColor: PURPLE_LIGHT },
  identity: { flex: 1, gap: 2 },
  patientName: { color: TEXT, fontSize: 15, fontWeight: '700' },
  patientMeta: { color: '#4B5563', fontSize: 12 },
  change: { color: '#6D28D9', fontSize: 14, fontWeight: '600' },
  patientOption: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 10, minHeight: 54 },

  filterRow:        { flexDirection: 'row', backgroundColor: WHITE, borderWidth: 1, borderColor: BORDER },
  filterTab:        { flex: 1, minWidth: 0, alignItems: 'center' },
  filterTabActive:  { backgroundColor: PURPLE },
  filterText:       { color: GRAY, fontWeight: '500' },
  filterTextActive: { color: WHITE, fontWeight: '600' },

  notice:     { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A' },
  noticeText: { color: TEXT, flex: 1, lineHeight: 17 },
  notShared:  { alignItems: 'center', backgroundColor: WHITE, borderWidth: 1, borderColor: BORDER },

  card:      { backgroundColor: WHITE, borderWidth: 1, borderColor: BORDER },
  cardTitle: { fontWeight: '700', color: TEXT },
});
