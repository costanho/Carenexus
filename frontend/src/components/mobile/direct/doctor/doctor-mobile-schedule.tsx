import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useBookingRules } from '@/hooks/use-doctor-slots';
import { addDays } from '@/lib/appointments/rules';
import { clinicNowLocal, formatClinicDate, formatClinicTime, toClinicLocal } from '@/lib/time/clinic';
import { ClinicalListProgress } from '../../shared/clinical-list-progress';
import { type ScheduleEntry, useDoctorSchedule } from '@/hooks/use-doctor-schedule';

const NAVY   = '#0D1B2E';
const WHITE  = '#FFFFFF';
const TEXT   = '#111827';
const GRAY   = '#6B7280';
const BORDER = '#E5E7EB';
const BG     = '#F9FAFB';
const BLUE   = '#4F46E5';
const GREEN  = '#047857';
const ORANGE = '#B45309';
const RED    = '#B91C1C';
const PURPLE = '#6D28D9';
const TEAL   = '#0F766E';

type IoniconsName = React.ComponentProps<typeof Ionicons>['name'];
type DateFilter   = 'today' | 'week' | 'all';
type AppStatus    = ScheduleEntry['status'];
/** ACTIVE (the default) hides cancelled appointments, like the dashboard's Today count. */
type StatusFilter = 'ACTIVE' | 'ALL' | AppStatus;

function useScale() {
  const { width, height } = useWindowDimensions();
  const s  = (n: number) => Math.round(n * (width  / 390));
  const sh = (n: number) => Math.round(n * (height / 844));
  return { s, sh };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function statusConfig(st: AppStatus) {
  switch (st) {
    case 'SCHEDULED':   return { bg: '#EEF2FF', color: BLUE,   label: 'Scheduled'   };
    case 'COMPLETED':   return { bg: '#D1FAE5', color: GREEN,  label: 'Completed'   };
    case 'CANCELLED':   return { bg: '#FEE2E2', color: RED,    label: 'Cancelled'   };
    case 'NO_SHOW':     return { bg: '#FEF3C7', color: ORANGE, label: 'No Show'     };
    case 'RESCHEDULED': return { bg: '#F5F3FF', color: PURPLE, label: 'Rescheduled' };
    case 'IN_PROGRESS': return { bg: '#CCFBF1', color: TEAL,  label: 'In Progress' };
    default:            return { bg: BG,        color: GRAY,  label: String(st)    };
  }
}

function typeConfig(t: ScheduleEntry['type']) {
  switch (t) {
    case 'IN_PERSON': return { icon: 'location-outline' as IoniconsName,  label: 'In Person', color: GREEN,  bg: '#D1FAE5' };
    case 'VIDEO':     return { icon: 'videocam-outline'  as IoniconsName, label: 'Video',     color: BLUE,   bg: '#EEF2FF' };
    case 'PHONE':     return { icon: 'call-outline'      as IoniconsName, label: 'Phone',     color: ORANGE, bg: '#FEF3C7' };
    default:          return { icon: 'calendar-outline'  as IoniconsName, label: String(t),   color: GRAY,   bg: BG        };
  }
}

function groupByDate(entries: ScheduleEntry[], today: string, timeZone: string): { label: string; items: ScheduleEntry[] }[] {
  const map = new Map<string, ScheduleEntry[]>();
  for (const entry of entries) {
    const start = toClinicLocal(entry.scheduled_at, timeZone);
    const date = formatClinicDate(start, 'Date unavailable', timeZone);
    const label = start?.slice(0, 10) === today ? `Today · ${date}` : date;
    const group = map.get(label);
    if (group) group.push(entry);
    else map.set(label, [entry]);
  }
  return Array.from(map.entries()).map(([label, items]) => ({ label, items }));
}

function consultLabel(c: ScheduleEntry['consultation']) {
  if (!c) return 'No consultation';
  if (c.status === 'DRAFT')       return 'Draft';
  if (c.status === 'IN_PROGRESS') return 'In Progress';
  if (c.status === 'CANCELLED')   return 'Cancelled';
  return 'Completed';
}

// ─── Stat Card ────────────────────────────────────────────────────────────────

function StatCard({ icon, iconBg, iconColor, label, value, s }: {
  icon: IoniconsName; iconBg: string; iconColor: string;
  label: string; value: number; s: (n: number) => number;
}) {
  return (
    <View style={[styles.statCard, { width: s(130), borderRadius: s(12), padding: s(12) }]}>
      <View style={[styles.statIconBg, { backgroundColor: iconBg, width: s(36), height: s(36), borderRadius: s(10) }]}>
        <Ionicons name={icon} size={s(18)} color={iconColor} />
      </View>
      <Text style={[styles.statValue, { fontSize: s(22), marginTop: s(6) }]}>{value}</Text>
      <Text style={[styles.statLabel, { fontSize: s(11) }]}>{label}</Text>
    </View>
  );
}

// ─── Appointment Card ─────────────────────────────────────────────────────────

function AppCard({ entry, s, clinicDay, timeZone }: { entry: ScheduleEntry; s: (n: number) => number; clinicDay: string; timeZone: string }) {
  const [expanded, setExpanded] = useState(false);
  const sc    = statusConfig(entry.status);
  const tc    = typeConfig(entry.type);
  const today = toClinicLocal(entry.scheduled_at, timeZone)?.slice(0, 10) === clinicDay;

  return (
    <View style={[
      styles.apptCard,
      { borderRadius: s(14), padding: s(14), marginBottom: s(10), borderLeftWidth: s(4), borderLeftColor: tc.color },
      today && styles.apptCardToday,
    ]}>
      {/* Header row: patient name + status badge */}
      <View style={[styles.apptHeader, { marginBottom: s(6) }]}>
        <Text style={[styles.apptPatient, { fontSize: s(15) }]} numberOfLines={1}>{entry.patient_name}</Text>
        <View style={[styles.badge, styles.noShrink, { backgroundColor: sc.bg, borderRadius: s(20), paddingHorizontal: s(8), paddingVertical: s(3) }]}>
          <Text style={[styles.badgeText, { fontSize: s(10), color: sc.color }]}>{sc.label}</Text>
        </View>
      </View>

      {/* Time row */}
      <Text style={[styles.apptTime, { fontSize: s(13), marginBottom: s(8) }]}>
        {formatClinicTime(entry.scheduled_at, '', timeZone)} · {formatClinicDate(entry.scheduled_at, '', timeZone)}
      </Text>

      {/* Type + duration chips */}
      <View style={[styles.metaRow, { gap: s(6), marginBottom: s(8) }]}>
        <View style={[styles.chip, { backgroundColor: tc.bg, borderRadius: s(20), paddingHorizontal: s(8), paddingVertical: s(3) }]}>
          <Ionicons name={tc.icon} size={s(11)} color={tc.color} />
          <Text style={[styles.chipText, { fontSize: s(10), color: tc.color, marginLeft: s(3) }]}>{tc.label}</Text>
        </View>
        <View style={[styles.chip, { backgroundColor: BG, borderRadius: s(20), paddingHorizontal: s(8), paddingVertical: s(3) }]}>
          <Ionicons name="time-outline" size={s(11)} color={GRAY} />
          <Text style={[styles.chipText, { fontSize: s(10), color: GRAY, marginLeft: s(3) }]}>{entry.duration_minutes} min</Text>
        </View>
        {!!entry.facility_name && (
          <View style={[styles.chip, { backgroundColor: BG, borderRadius: s(20), paddingHorizontal: s(8), paddingVertical: s(3) }]}>
            <Ionicons name="business-outline" size={s(11)} color={GRAY} />
            <Text style={[styles.chipText, { fontSize: s(10), color: GRAY, marginLeft: s(3) }]} numberOfLines={1}>{entry.facility_name}</Text>
          </View>
        )}
      </View>

      {/* Reason */}
      {!!entry.reason_for_visit && (
        <Text style={[styles.apptReason, { fontSize: s(12), marginBottom: s(8) }]} numberOfLines={2}>
          {entry.reason_for_visit}
        </Text>
      )}

      {/* Consultation footer */}
      <View style={[styles.consultRow, { gap: s(5) }]}>
        <Ionicons
          name={entry.consultation ? 'document-text-outline' : 'document-outline'}
          size={s(13)}
          color={entry.consultation ? BLUE : GRAY}
        />
        <Text style={[styles.consultText, { fontSize: s(11), color: entry.consultation ? BLUE : GRAY }]} numberOfLines={1}>
          {entry.consultation ? `Consultation: ${consultLabel(entry.consultation)}` : 'No consultation'}
        </Text>
      </View>
      {entry.type === 'VIDEO' && (entry.status === 'SCHEDULED' || entry.status === 'RESCHEDULED') && (
        <Text style={{ fontSize: s(10), color: GRAY, marginTop: s(4) }}>Join video consultations from the CareNexus web app.</Text>
      )}

      {/* Details (same fields as web): identifiers a doctor needs to find the patient or appointment elsewhere */}
      <TouchableOpacity
        style={[styles.detailsToggle, { paddingTop: s(8), marginTop: s(8), gap: s(4) }]}
        onPress={() => setExpanded(v => !v)}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={expanded ? `Hide details for ${entry.patient_name}` : `Show details for ${entry.patient_name}`}
        accessibilityState={{ expanded }}
        hitSlop={6}
      >
        <Text style={[styles.detailsToggleText, { fontSize: s(12) }]}>{expanded ? 'Hide details' : 'View details'}</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={s(13)} color={BLUE} />
      </TouchableOpacity>
      {expanded && (
        <View style={{ gap: s(6), marginTop: s(8) }}>
          {([
            ['Patient ID',  entry.patient_system_id || '—'],
            ['Appointment', `#${entry.appointment_id}`],
            ['Reason',      entry.reason_for_visit ?? '—'],
            ['Notes',       entry.notes ?? '—'],
          ] as [string, string][]).map(([label, value]) => (
            <View key={label} style={[styles.detailLine, { gap: s(10) }]}>
              <Text style={[styles.detailLabel, { fontSize: s(11) }]}>{label}</Text>
              <Text style={[styles.detailValue, { fontSize: s(12) }]} selectable>{value}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function DoctorMobileSchedule() {
  const { s, sh } = useScale();
  const { entries, loading, error, refetch, hasMore, loadingMore, loadMore } = useDoctorSchedule();
  const { rules: { timeZone } } = useBookingRules();
  const [dateFilter,   setDateFilter]   = useState<DateFilter>('today');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ACTIVE');

  const now = clinicNowLocal(new Date(), timeZone);
  const today = now.slice(0, 10);
  const weekEnd = addDays(today, 7);

  const stats = useMemo(() => ({
    total:     entries.length,
    today:     entries.filter(e =>
      e.status !== 'CANCELLED' && toClinicLocal(e.scheduled_at, timeZone)?.slice(0, 10) === today,
    ).length,
    completed: entries.filter(e => e.status === 'COMPLETED').length,
    // Booked or moved and still ahead in clinic time; past ones never closed out are not upcoming.
    upcoming:  entries.filter(e => (e.status === 'SCHEDULED' || e.status === 'RESCHEDULED') && (toClinicLocal(e.scheduled_at, timeZone) ?? '') > now).length,
  }), [entries, today, now, timeZone]);

  const filtered = useMemo(() => {
    return entries
      .filter(e => {
        const date = toClinicLocal(e.scheduled_at, timeZone)?.slice(0, 10) ?? '';
        if (dateFilter === 'today') return date === today;
        if (dateFilter === 'week')  return date >= today && date <= weekEnd;
        return true;
      })
      .filter(e => statusFilter === 'ALL'
        || (statusFilter === 'ACTIVE' ? e.status !== 'CANCELLED' : e.status === statusFilter))
      .sort((a, b) => (toClinicLocal(a.scheduled_at, timeZone) ?? '').localeCompare(toClinicLocal(b.scheduled_at, timeZone) ?? ''));
  }, [entries, dateFilter, statusFilter, today, weekEnd, timeZone]);

  const groups = useMemo(() => groupByDate(filtered, today, timeZone), [filtered, today, timeZone]);

  const dateFilters: { key: DateFilter; label: string }[] = [
    { key: 'today', label: 'Today'     },
    { key: 'week',  label: 'This Week' },
    { key: 'all',   label: 'All Time'  },
  ];

  const statusFilters: { key: StatusFilter; label: string }[] = [
    { key: 'ACTIVE',      label: 'Active'      },
    { key: 'ALL',         label: 'All incl. cancelled' },
    { key: 'SCHEDULED',   label: 'Scheduled'   },
    { key: 'COMPLETED',   label: 'Completed'   },
    { key: 'CANCELLED',   label: 'Cancelled'   },
    { key: 'NO_SHOW',     label: 'No Show'     },
    { key: 'RESCHEDULED', label: 'Rescheduled' },
  ];

  return (
    <View style={styles.container}>
      {/* Navy Header */}
      <View style={[styles.header, { paddingTop: s(12), paddingHorizontal: s(16), paddingBottom: s(16) }]}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { fontSize: s(20) }]} accessibilityRole="header">My Schedule</Text>
          <Text style={[styles.headerSub, { fontSize: s(12), marginTop: s(2) }]}>Appointments & Consultations</Text>
        </View>
        <TouchableOpacity
          onPress={refetch}
          style={[styles.refreshBtn, { width: s(36), height: s(36), borderRadius: s(18) }]}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Refresh"
        >
          <Ionicons name="refresh-outline" size={s(18)} color={WHITE} />
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={{ padding: s(16), paddingBottom: sh(80) }}
        showsVerticalScrollIndicator={false}
      >
        {/* Full-screen states only before the first load; a refetch keeps the list (and scroll position) in place. */}
        {loading && entries.length === 0 ? (
          <View style={[styles.center, { paddingVertical: s(60) }]}>
            <ActivityIndicator size="large" color={BLUE} />
          </View>
        ) : error && entries.length === 0 ? (
          <View style={[styles.center, { paddingVertical: s(60), gap: s(10) }]}>
            <Ionicons name="alert-circle-outline" size={s(48)} color={RED} />
            <Text style={[styles.errorText, { fontSize: s(14) }]}>{error}</Text>
            <TouchableOpacity
              style={[styles.retryBtn, { borderRadius: s(8), paddingHorizontal: s(20), paddingVertical: s(10) }]}
              onPress={refetch}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Retry loading schedule"
            >
              <Text style={[styles.retryBtnText, { fontSize: s(14) }]}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {/* Stats */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ marginBottom: s(16) }}
              contentContainerStyle={{ gap: s(10) }}
            >
              <StatCard icon="calendar-outline"         iconBg="#EEF2FF" iconColor={BLUE}  label="Total"     value={stats.total}     s={s} />
              <StatCard icon="today-outline"            iconBg="#D1FAE5" iconColor={GREEN} label="Today"     value={stats.today}     s={s} />
              <StatCard icon="checkmark-circle-outline" iconBg="#D1FAE5" iconColor={GREEN} label="Completed" value={stats.completed} s={s} />
              <StatCard icon="time-outline"             iconBg="#EEF2FF" iconColor={BLUE}  label="Upcoming"  value={stats.upcoming}  s={s} />
            </ScrollView>

            {/* Date filter tabs */}
            <View style={[styles.dateTabs, { borderRadius: s(10), padding: s(4), marginBottom: s(12) }]} accessibilityRole="tablist">
              {dateFilters.map(f => (
                <TouchableOpacity
                  key={f.key}
                  style={[
                    styles.dateTab,
                    { flex: 1, borderRadius: s(8), paddingVertical: s(8) },
                    dateFilter === f.key && styles.dateTabActive,
                  ]}
                  onPress={() => setDateFilter(f.key)}
                  activeOpacity={0.7}
                  accessibilityRole="tab"
                  accessibilityLabel={f.label}
                  accessibilityState={{ selected: dateFilter === f.key }}
                >
                  <Text style={[styles.dateTabText, { fontSize: s(12) }, dateFilter === f.key && styles.dateTabTextActive]} numberOfLines={1}>
                    {f.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Status pills */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ marginBottom: s(16) }}
              contentContainerStyle={{ gap: s(8) }}
            >
              {statusFilters.map(f => (
                <TouchableOpacity
                  key={f.key}
                  style={[
                    styles.pill,
                    { borderRadius: s(20), paddingHorizontal: s(12), paddingVertical: s(6) },
                    statusFilter === f.key && styles.pillActive,
                  ]}
                  onPress={() => setStatusFilter(f.key)}
                  activeOpacity={0.7}
                  accessibilityRole="tab"
                  accessibilityLabel={`Status: ${f.label}`}
                  accessibilityState={{ selected: statusFilter === f.key }}
                >
                  <Text style={[styles.pillText, { fontSize: s(12) }, statusFilter === f.key && styles.pillTextActive]}>
                    {f.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            {!!error && (
              <Text style={[styles.inlineError, { fontSize: s(12), marginBottom: s(8) }]} accessibilityRole="alert">{error}</Text>
            )}

            {/* Result count */}
            <Text style={[styles.resultCount, { fontSize: s(12), marginBottom: s(12) }]}>
              {filtered.length} appointment{filtered.length !== 1 ? 's' : ''}
            </Text>

            {/* Appointment groups */}
            {groups.length === 0 ? (
              <View style={[styles.center, { paddingVertical: s(48), gap: s(8) }]}>
                <Ionicons name="calendar-outline" size={s(52)} color={BORDER} />
                <Text style={[styles.emptyTitle, { fontSize: s(16) }]}>{hasMore ? 'No matching appointments in loaded results' : 'No appointments found'}</Text>
                <Text style={[styles.errorText, { fontSize: s(13) }]}>Try adjusting your filters</Text>
              </View>
            ) : (
              groups.map(g => (
                <View key={g.label} style={{ marginBottom: s(16) }}>
                  <Text style={[styles.groupLabel, { fontSize: s(11), marginBottom: s(8) }]} accessibilityRole="header">{g.label}</Text>
                  {g.items.map(e => <AppCard key={e.appointment_id} entry={e} s={s} clinicDay={today} timeZone={timeZone} />)}
                </View>
              ))
            )}
          </>
        )}
        <ClinicalListProgress hasMore={hasMore} loadingMore={loadingMore} loadMore={loadMore} refetch={refetch} />
      </ScrollView>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  joinBtn: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: BLUE, marginLeft: 'auto' },
  container: { flex: 1, backgroundColor: BG },
  scroll:    { flex: 1 },
  center:    { alignItems: 'center', justifyContent: 'center' },

  header:      { backgroundColor: NAVY, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  headerTitle: { color: WHITE, fontWeight: '700' },
  headerSub:   { color: '#8BA3BE' },
  refreshBtn:  { backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },

  statCard:   { backgroundColor: WHITE, borderWidth: 1, borderColor: BORDER },
  statIconBg: { alignItems: 'center', justifyContent: 'center' },
  statValue:  { fontWeight: '700', color: TEXT },
  statLabel:  { color: GRAY },

  dateTabs:      { flexDirection: 'row', backgroundColor: WHITE, borderWidth: 1, borderColor: BORDER },
  dateTab:       { alignItems: 'center' },
  dateTabActive: { backgroundColor: BLUE },
  dateTabText:   { fontWeight: '500', color: GRAY },
  dateTabTextActive: { color: WHITE, fontWeight: '600' },

  pill:          { borderWidth: 1, borderColor: BORDER, backgroundColor: WHITE },
  pillActive:    { backgroundColor: '#EEF2FF', borderColor: BLUE },
  pillText:      { fontWeight: '500', color: GRAY },
  pillTextActive:{ color: BLUE, fontWeight: '600' },

  resultCount: { color: GRAY, fontWeight: '500' },
  groupLabel:  { fontWeight: '700', color: GRAY, letterSpacing: 0.8, textTransform: 'uppercase' },

  apptCard:     { backgroundColor: WHITE, borderWidth: 1, borderColor: BORDER },
  apptCardToday:{ borderColor: BLUE },
  apptHeader:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  apptPatient:  { fontWeight: '700', color: TEXT, flex: 1, marginRight: 8 },
  apptTime:     { color: GRAY },
  badge:        { flexDirection: 'row', alignItems: 'center' },
  noShrink:     { flexShrink: 0 },
  badgeText:    { fontWeight: '600' },
  metaRow:      { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  chip:         { flexDirection: 'row', alignItems: 'center' },
  chipText:     { fontWeight: '500' },
  apptReason:   { color: GRAY, lineHeight: 18 },
  consultRow:   { flexDirection: 'row', alignItems: 'center' },
  consultText:  { fontWeight: '500', flexShrink: 1 },
  detailsToggle:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: BORDER },
  detailsToggleText: { fontWeight: '600', color: BLUE },
  detailLine:        { flexDirection: 'row', alignItems: 'flex-start' },
  detailLabel:       { width: 92, color: GRAY, fontWeight: '500' },
  detailValue:       { flex: 1, color: TEXT },
  inlineError:  { color: RED },

  errorText:    { color: GRAY, textAlign: 'center' },
  retryBtn:     { backgroundColor: BLUE },
  retryBtnText: { color: WHITE, fontWeight: '600' },
  emptyTitle:   { fontWeight: '600', color: TEXT },
});
