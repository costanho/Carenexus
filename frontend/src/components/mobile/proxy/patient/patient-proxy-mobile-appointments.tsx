import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useState } from 'react';
import { AppState, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  useCaregiverActivity,
  type CaregiverDependent,
  type CaregiverAppointment,
} from '@/hooks/use-caregiver-dependents';
import { useBookingRules } from '@/hooks/use-doctor-slots';
import { clinicNowLocal, formatClinicDate, formatClinicTime } from '@/lib/time/clinic';
import { ClinicalListProgress } from '../../shared/clinical-list-progress';
import { hasCaregiverPermission, isGuardianVerificationOutstanding } from '@/lib/caregiver/permissions';
import { EmptyState, ErrorState, LoadingState } from '@/components/web/proxy/patient/proxy-states';
import { ProxyWebAction } from './proxy-web-action';
import {
  BG, BORDER, GRAY, GREEN, ORANGE, PURPLE, PURPLE_BG, PURPLE_LIGHT, RED, TEXT, WHITE,
  depFirstName, depName, FilterTabs, guardianPendingText, NotSharedState,
  ScreenHeader, StatRow, useDoctorNames, useScale, type IoniconsName,
} from './patient-proxy-mobile-shared';

type Filter = 'upcoming' | 'past' | 'cancelled' | 'all';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'upcoming',  label: 'Upcoming' },
  { key: 'past',      label: 'Past' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'all',       label: 'All' },
];

const ACTIVE_STATUSES = new Set(['SCHEDULED', 'RESCHEDULED']);

function isUpcoming(a: CaregiverAppointment, now: string) {
  return ACTIVE_STATUSES.has(a.status) && a.scheduledAt > now;
}
function inFilter(a: CaregiverAppointment, f: Filter, now: string) {
  if (f === 'all')       return true;
  if (f === 'cancelled') return a.status === 'CANCELLED';
  if (f === 'upcoming')  return isUpcoming(a, now);
  return a.status !== 'CANCELLED' && !isUpcoming(a, now);
}

function statusInfo(a: CaregiverAppointment, now: string): { label: string; bg: string; text: string } {
  switch (a.status) {
    case 'CANCELLED': return { label: 'Cancelled', bg: '#FEE2E2', text: RED };
    case 'COMPLETED': return { label: 'Completed', bg: '#D1FAE5', text: GREEN };
    case 'NO_SHOW':   return { label: 'Missed',    bg: '#FEF3C7', text: ORANGE };
    case 'SCHEDULED':
    case 'RESCHEDULED':
      // A past visit that was never marked done or cancelled is not "upcoming"
      if (!isUpcoming(a, now)) return { label: 'Awaiting update', bg: '#F3F4F6', text: GRAY };
      return { label: a.status === 'RESCHEDULED' ? 'Rescheduled' : 'Scheduled', bg: PURPLE_LIGHT, text: PURPLE };
    default: {
      const t = (a.status ?? '').replace(/_/g, ' ').toLowerCase();
      return { label: t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Unknown', bg: '#F3F4F6', text: GRAY };
    }
  }
}

function typeInfo(type: string | null): { label: string; icon: IoniconsName } {
  if (type === 'VIDEO') return { label: 'Video call', icon: 'videocam-outline' };
  if (type === 'PHONE') return { label: 'Phone call', icon: 'call-outline' };
  return { label: 'In person', icon: 'business-outline' };
}

function Detail({ icon, text, color = GRAY }: { icon: IoniconsName; text: string; color?: string }) {
  const { s } = useScale();
  return (
    <View style={[styles.detail, { gap: s(5) }]}>
      <Ionicons name={icon} size={s(13)} color={color} importantForAccessibility="no" />
      <Text style={[styles.detailText, { fontSize: s(12), color }]} numberOfLines={1}>{text}</Text>
    </View>
  );
}

function AppointmentCard({ appt, doctor, now, timeZone }: {
  appt: CaregiverAppointment; timeZone: string; doctor: string | null; now: string;
}) {
  const { s } = useScale();
  const st       = statusInfo(appt, now);
  const type     = typeInfo(appt.type);
  const upcoming = isUpcoming(appt, now);
  const day      = formatClinicDate(appt.scheduledAt, '—', timeZone);
  const time     = formatClinicTime(appt.scheduledAt, '', timeZone);
  const duration = appt.durationMinutes ? `${appt.durationMinutes} min` : '';
  // Only the doctor can confirm the time, so for the caregiver this is a plain status, never a control
  const timePending = upcoming && appt.type === 'VIDEO' && appt.callStatus === 'NEEDS_TIME_CONFIRMATION';
  const title = appt.reasonForVisit?.trim() || 'Appointment';

  const a11y = [
    title, st.label, day, time, duration, type.label,
    doctor ? `with ${doctor}` : null, timePending ? 'Time to be confirmed' : null,
  ].filter(Boolean).join(', ');

  return (
    <View
      style={[styles.card, { borderRadius: s(14), padding: s(14), gap: s(10), marginBottom: s(10) }, upcoming && styles.cardUpcoming]}
      accessible
      accessibilityLabel={a11y}
    >
      <View style={[styles.cardHead, { gap: s(10) }]}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.cardTitle, { fontSize: s(14) }]} numberOfLines={2}>{title}</Text>
        </View>
        <View style={[styles.badge, { backgroundColor: st.bg, borderRadius: s(12), paddingHorizontal: s(8), paddingVertical: s(3) }]}>
          <Text style={{ fontSize: s(11), fontWeight: '600', color: st.text }} numberOfLines={1}>{st.label}</Text>
        </View>
      </View>

      <View style={[styles.details, { rowGap: s(6), columnGap: s(14) }]}>
        <Detail icon="calendar-outline" text={day} />
        <Detail icon="time-outline" text={[time, duration].filter(Boolean).join(' · ') || '—'} />
        <Detail icon={type.icon} text={type.label} color={appt.type === 'VIDEO' ? PURPLE : GRAY} />
        {doctor ? <Detail icon="person-outline" text={doctor} /> : null}
      </View>

      {timePending && (
        <View style={[styles.pending, { borderRadius: s(8), paddingHorizontal: s(10), paddingVertical: s(6), gap: s(6) }]}>
          <Ionicons name="hourglass-outline" size={s(13)} color={ORANGE} importantForAccessibility="no" />
          <Text style={{ fontSize: s(12), color: TEXT, flexShrink: 1 }}>Time to be confirmed</Text>
        </View>
      )}

      {appt.notes?.trim() ? (
        <View style={[styles.notes, { borderRadius: s(8), padding: s(10) }]}>
          <Text style={{ fontSize: s(12), color: GRAY, lineHeight: s(17) }} numberOfLines={4}>{appt.notes.trim()}</Text>
        </View>
      ) : null}
    </View>
  );
}

export default function PatientProxyMobileAppointments({ dependent, onBack }: {
  dependent: CaregiverDependent;
  onBack?: () => void;
}) {
  const { s } = useScale();
  const { rules: { timeZone } } = useBookingRules();
  const canRead = hasCaregiverPermission(dependent, 'APPOINTMENTS');
  const { appointments, loading, error, refetch, hasMore, loadingMore, loadMore } = useCaregiverActivity({
    patientSystemId: dependent.patientSystemId, enabled: canRead,
  });
  // The booking handoff opens the web app. Refresh this patient's visits on return.
  useEffect(() => {
    if (!canRead) return;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refetch();
    });
    return () => subscription.remove();
  }, [canRead, refetch]);
  const doctorName = useDoctorNames();
  const [filter, setFilter] = useState<Filter>('upcoming');
  const now = clinicNowLocal(new Date(), timeZone);
  const scoped = useMemo(
    () => appointments.filter(a => a.patientSystemId === dependent.patientSystemId),
    [appointments, dependent.patientSystemId],
  );
  const visible = scoped.filter(a => inFilter(a, filter, now))
    .sort((a, b) => filter === 'upcoming' ? a.scheduledAt.localeCompare(b.scheduledAt) : b.scheduledAt.localeCompare(a.scheduledAt));

  function renderBody() {
    if (isGuardianVerificationOutstanding(dependent)) {
      return <NotSharedState title="Waiting for guardian verification" sub={guardianPendingText(depFirstName(dependent))} />;
    }
    if (!canRead) {
      return <NotSharedState title={`${depFirstName(dependent)}'s appointments are not shared with you`} />;
    }
    if (loading) return <LoadingState label="Loading appointments" />;
    if (error) return <ErrorState message={error} onRetry={refetch} />;
    return (
      <>
        <StatRow items={[
          { label: 'Upcoming',  value: String(scoped.filter(a => isUpcoming(a, now)).length), bg: PURPLE_LIGHT, color: PURPLE },
          { label: 'Completed', value: String(scoped.filter(a => a.status === 'COMPLETED').length), bg: '#D1FAE5', color: GREEN },
          { label: hasMore ? 'Loaded' : 'Total', value: String(scoped.length), bg: PURPLE_BG, color: PURPLE },
        ]} />
        <FilterTabs label="Appointment filter" options={FILTERS} value={filter} onChange={setFilter} />
        {visible.length === 0 ? (
          <EmptyState
            icon="calendar-outline"
            title={hasMore ? 'No matching appointments loaded' : filter === 'upcoming' ? 'No upcoming appointments' : filter === 'cancelled' ? 'No cancelled appointments' : filter === 'past' ? 'No past appointments' : 'No appointments yet'}
          />
        ) : visible.map(a => (
          <AppointmentCard
            key={a.appointmentId}
            appt={a}
            doctor={a.doctorName ?? doctorName(a.doctorSystemId)}
            now={now}
            timeZone={timeZone}
          />
        ))}
        <ClinicalListProgress hasMore={hasMore} loadingMore={loadingMore} loadMore={loadMore} />
      </>
    );
  }

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={{ padding: s(14), paddingBottom: s(24) }} showsVerticalScrollIndicator={false}>
      <ScreenHeader title="Schedule" sub={`Appointments for ${depName(dependent)}`} onBack={onBack} backLabel="Back to profile" />
      {hasCaregiverPermission(dependent, 'MANAGE_APPOINTMENTS') && (
        <ProxyWebAction destination="booking" patientSystemId={dependent.patientSystemId} label={`Book for ${depFirstName(dependent)} on the web`} />
      )}
      {renderBody()}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: BG },

  card:         { backgroundColor: WHITE, borderWidth: 1, borderColor: BORDER },
  cardUpcoming: { borderLeftWidth: 3, borderLeftColor: PURPLE },
  cardHead:     { flexDirection: 'row', alignItems: 'flex-start' },
  cardTitle:    { fontWeight: '700', color: TEXT },
  badge:        { flexShrink: 0 },

  details:    { flexDirection: 'row', flexWrap: 'wrap' },
  detail:     { flexDirection: 'row', alignItems: 'center', maxWidth: '100%' },
  detailText: { flexShrink: 1 },

  pending: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFBEB', alignSelf: 'flex-start' },
  notes:   { backgroundColor: BG },
});
