import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BookingForm } from '@/components/web/appointments';
import { useDependents } from '@/components/web/sections/proxy-dependents';
import {
  Banner, type BannerTone, Button, Card, colors, decorative, EmptyView, ErrorView, fontSize, Icon, type IoniconsName,
  LoadingView, NoAccessView, ROLE_THEME, Screen, space, STATUS_TONES, type StatusToneName, Tabs,
} from '@/components/web/ui';
import { useBookingRules } from '@/hooks/use-doctor-slots';
import { useCaregiverActivity } from '@/hooks/use-caregiver-dependents';
import { useSectionNav } from '@/hooks/use-section-nav';
import type { AppointmentDto } from '@/lib/appointments/types';
import { effectivePermission } from '@/lib/caregiver/permissions';
import type { CaregiverAppointment } from '@/lib/caregiver/types';
import type { SectionProps } from '@/lib/nav/sections';
import { clinicNowLocal, formatClinicDate, formatClinicDateTime } from '@/lib/time/clinic';
import { CancelAppointmentDialog } from './booking/cancel-appointment-dialog';
import { ProxyAppointmentCard } from './booking/proxy-appointment-card';
import {
  type AppointmentPhase, appointmentPhase, compareForList, dependentName, schedulingAccess,
} from './booking/scheduling';
import { useSchedulingRefusal } from './booking/use-scheduling-refusal';

// The dashboard selects one dependent. Booking and calendar access are independent permissions for that person.

type Filter = 'all' | 'upcoming' | 'awaiting-outcome' | 'completed' | 'cancelled';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all',              label: 'All' },
  { key: 'upcoming',         label: 'Upcoming' },
  { key: 'awaiting-outcome', label: 'Awaiting outcome' },
  { key: 'completed',        label: 'Completed' },
  { key: 'cancelled',        label: 'Cancelled' },
];

const EMPTY_FILTER: Record<Filter, string> = {
  'all':              'No appointments found',
  'upcoming':         'No upcoming appointments',
  'awaiting-outcome': 'No appointments awaiting an outcome',
  'completed':        'No completed appointments',
  'cancelled':        'No cancelled appointments',
};

function isFilter(value: string | undefined): value is Filter {
  return !!value && FILTERS.some(f => f.key === value);
}

function inFilter(filter: Filter, phase: AppointmentPhase): boolean {
  switch (filter) {
    case 'all':       return true;
    case 'upcoming':  return phase === 'upcoming' || phase === 'in-progress';
    default:          return phase === filter;
  }
}

/** The clinic's wall clock, refreshed every minute so an appointment moves from Upcoming on time. */
function useClinicMinute(timeZone: string): string {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  return clinicNowLocal(now, timeZone);
}

function StatTile({ value, label, icon, tone }: { value: string; label: string; icon: IoniconsName; tone: StatusToneName }) {
  const c = STATUS_TONES[tone];
  return (
    <Card style={styles.stat}>
      <View role="group" aria-label={`${label}: ${value}`}>
        <Text style={[styles.statValue, { color: c.fg }]} {...decorative}>{value}</Text>
        <Text style={styles.statLabel} {...decorative}>{label}</Text>
      </View>
      <View style={[styles.statIcon, { backgroundColor: c.bg }]} {...decorative}>
        <Icon name={icon} size={18} color={c.fg} />
      </View>
    </Card>
  );
}

type Props = Partial<Pick<SectionProps, 'params' | 'theme'>>;

export default function PatientProxyAppointments(props: Props) {
  const nav = useSectionNav();
  const params = props.params ?? nav.params;
  const theme = props.theme ?? ROLE_THEME.proxy;

  const patientParam = params.patient?.trim() || '';
  const booking = params.mode === 'book';
  const filter: Filter = isFilter(params.tab) ? params.tab : 'all';
  const initialDate = params.date?.trim() || null;

  const { rules: { timeZone } } = useBookingRules();
  const now = useClinicMinute(timeZone);
  const people = useDependents();
  const selected = people.dependents.find(d => d.patientSystemId === patientParam);
  const name = dependentName(selected);
  const access = selected && !people.loading && !people.error ? schedulingAccess(selected) : null;
  const bookable = access?.allowed === true;
  const readable = !people.loading && !people.error && effectivePermission(selected, 'canViewAppointments');
  const activity = useCaregiverActivity({ patientSystemId: patientParam, enabled: readable && !booking });

  const [notice, setNotice] = useState<{ tone: BannerTone; text: string } | null>(null);
  const [cancelling, setCancelling] = useState<CaregiverAppointment | null>(null);
  const { refetch: refetchPeople } = people;
  const { refetch: refetchActivity } = activity;

  function onForbidden() {
    setNotice({ tone: 'danger', text: `Your access no longer allows you to book or change appointments for ${name}.` });
    setCancelling(null);
    refetchPeople();
  }
  useSchedulingRefusal(onForbidden);

  const setFilter = (next: Filter) => nav.setParams({ tab: next === 'all' ? undefined : next });

  function openBooking() {
    if (!bookable) return;
    setNotice(null);
    nav.setParams({ mode: 'book' });
  }

  function closeBooking() {
    nav.setParams({ mode: undefined, date: undefined });
  }

  // A pending booking may finish after the caregiver has switched to a different patient.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function handleBooked(appointment: AppointmentDto) {
    if (!mounted.current || appointment.patientSystemId !== patientParam) return;
    const doctor = appointment.doctorName?.trim();
    setNotice({
      tone: 'success',
      text: `Appointment booked for ${name}${doctor ? ` with ${doctor}` : ''} on `
        + `${formatClinicDateTime(appointment.scheduledAt, 'the chosen time', timeZone)}.`,
    });
    nav.setParams({ mode: undefined, date: undefined, tab: 'upcoming' });
  }

  function handleRescheduled(_appt: CaregiverAppointment, updated: AppointmentDto, changed: boolean) {
    setNotice({
      tone: changed ? 'success' : 'info',
      text: changed
        ? `${name}'s appointment was moved to ${formatClinicDateTime(updated.scheduledAt, '', timeZone)}.`
        : 'The appointment already had that time, so nothing changed.',
    });
    refetchActivity();
  }

  function handleClosedMeanwhile(_appt: CaregiverAppointment, reason: string) {
    setNotice({ tone: 'warning', text: reason });
    refetchActivity();
  }

  function handleCancelled(appt: CaregiverAppointment) {
    setCancelling(null);
    setNotice({
      tone: 'success',
      text: `${name}'s appointment on ${formatClinicDate(appt.scheduledAt, '', timeZone)} was cancelled.`,
    });
    refetchActivity();
  }

  // ── The list ──────────────────────────────────────────────────────────────────────────────────────────────

  const phaseOf = useCallback((a: CaregiverAppointment) => appointmentPhase(a, now), [now]);

  const rows = useMemo(() => [...activity.appointments].sort((a, b) => compareForList(a, b, phaseOf)),
    [activity.appointments, phaseOf]);

  const counts = useMemo(() => {
    const c = { upcoming: 0, awaiting: 0, completed: 0 };
    for (const a of rows) {
      const p = phaseOf(a);
      if (p === 'upcoming' || p === 'in-progress') c.upcoming++;
      else if (p === 'awaiting-outcome') c.awaiting++;
      else if (p === 'completed') c.completed++;
    }
    return c;
  }, [rows, phaseOf]);

  const visible = rows.filter(a => inFilter(filter, phaseOf(a)));
  const total = String(activity.totalAppointments);
  const partial = activity.hasMore ? '+' : '';

  const unavailable = people.loading ? <LoadingView label="Checking appointment access…" />
    : people.error ? <ErrorView message={people.error} onRetry={refetchPeople} />
    : !selected ? <NoAccessView message="Choose a linked patient to see appointments." />
    : null;

  // ── Booking view ──────────────────────────────────────────────────────────────────────────────────────────

  if (booking) {
    return (
      <Screen
        title="Book an Appointment"
        subtitle={`Booking for ${name}`}
        theme={theme}
        actions={<Button label="Back to appointments" icon="arrow-back-outline" variant="secondary" onPress={closeBooking} />}
      >
        <View style={styles.page}>
          {notice ? <Banner tone={notice.tone} text={notice.text} onDismiss={() => setNotice(null)} /> : null}
          {unavailable ?? (bookable ? (
            <BookingForm
              key={patientParam}
              bookingForDependent
              patientSystemId={patientParam}
              patientName={name}
              initialDate={initialDate}
              onBooked={handleBooked}
              theme={theme}
            />
          ) : (
            <NoAccessView message={access && !access.allowed ? access.reason : `You cannot book appointments for ${name}.`} />
          ))}
        </View>
      </Screen>
    );
  }

  // ── List view ─────────────────────────────────────────────────────────────────────────────────────────────

  const loadingFirst = activity.loading && activity.appointments.length === 0;

  return (
    <Screen
      title="Appointments"
      subtitle={`Appointments for ${selected ? name : 'the selected patient'}`}
      theme={theme}
      actions={(
        <Button
          label="Book appointment"
          icon="add-circle-outline"
          onPress={openBooking}
          disabled={!bookable}
          accessibilityLabel={`Book appointment for ${name}`}
        />
      )}
    >
      <View style={styles.page}>
        {notice ? <Banner tone={notice.tone} text={notice.text} onDismiss={() => setNotice(null)} /> : null}

        {readable && access && !access.allowed ? (
          <Banner tone="info" text={access.reason} />
        ) : null}

        {unavailable ?? (!readable ? (
          <NoAccessView message={`Appointments for ${name} are not shared with you.`} />
        ) : loadingFirst ? (
          <LoadingView label="Loading appointments…" />
        ) : activity.error && activity.appointments.length === 0 ? (
          <ErrorView message={activity.error} onRetry={refetchActivity} />
        ) : (
          <>
            {activity.error ? (
              <Banner tone="danger" text={activity.error} action={{ label: 'Retry', onPress: refetchActivity }} />
            ) : null}

            <View style={styles.stats}>
              <StatTile value={total} label="Total" icon="calendar-outline" tone="neutral" />
              <StatTile value={`${counts.upcoming}`} label="Upcoming" icon="time-outline" tone="info" />
              <StatTile value={`${counts.awaiting}${partial}`} label="Awaiting outcome" icon="hourglass-outline" tone="warning" />
              <StatTile value={`${counts.completed}${partial}`} label="Done" icon="checkmark-circle-outline" tone="success" />
            </View>

            {activity.from ? (
              <Text style={styles.window}>
                Showing appointments from {formatClinicDate(activity.from, '', timeZone)}
                {activity.to ? ` to ${formatClinicDate(activity.to, '', timeZone)}` : ' onwards'}.
                {activity.hasMore ? ' Older appointments load with "Load more appointments".' : ''}
              </Text>
            ) : null}

            <Tabs tabs={FILTERS} active={filter} onChange={setFilter} label="Appointment filter" />

            {visible.length === 0 ? (
              <EmptyView
                icon="calendar-outline"
                title={rows.length === 0 ? 'No appointments yet' : EMPTY_FILTER[filter]}
                sub={rows.length === 0
                  ? `There are no appointments for ${name} in this period.`
                  : activity.hasMore ? 'More appointments may be on later pages.' : undefined}
                action={rows.length === 0 && bookable
                  ? { label: 'Book appointment', icon: 'add-circle-outline', onPress: openBooking }
                  : undefined}
              />
            ) : (
              <View style={styles.list}>
                {visible.map(a => (
                  <ProxyAppointmentCard
                    key={a.appointmentId}
                    appt={a}
                    phase={phaseOf(a)}
                    patientName={name}
                    timeZone={timeZone}
                    canManage={bookable}
                    canJoinCalls={effectivePermission(selected, 'canJoinCalls')}
                    onActionStart={() => setNotice(null)}
                    onCancel={setCancelling}
                    onRescheduled={handleRescheduled}
                    onClosedMeanwhile={handleClosedMeanwhile}
                  />
                ))}
              </View>
            )}

            {activity.hasMore ? (
              <Button
                label="Load more appointments"
                variant="secondary"
                icon="chevron-down-outline"
                onPress={activity.loadMore}
                loading={activity.loadingMore}
                fullWidth
              />
            ) : null}
          </>
        ))}
      </View>

      <CancelAppointmentDialog
        appointment={bookable && readable && cancelling?.patientSystemId === patientParam ? cancelling : null}
        patientName={name}
        timeZone={timeZone}
        onClose={() => setCancelling(null)}
        onCancelled={handleCancelled}
        onForbidden={onForbidden}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  page:   { gap: space.lg, minWidth: 0 },
  list:   { gap: space.md },
  stats:  { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  stat:   {
    flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 0,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm,
  },
  statValue: { fontSize: fontSize.title, fontWeight: '700' },
  statLabel: { fontSize: fontSize.xs, color: colors.textMuted, marginTop: 2 },
  statIcon:  { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  window:    { fontSize: fontSize.xs, color: colors.textMuted, lineHeight: 17 },
});
