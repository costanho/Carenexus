import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Banner, Button, colors, fontSize, LoadingView, space, STATUS_TONES } from '@/components/web/ui';
import { usePolling } from '@/hooks/use-page-active';
import { useCurrentUser } from '@/hooks/use-current-user';
import { useDoctorSlots, type DoctorSlotsState } from '@/hooks/use-doctor-slots';
import { availableClinicSlots, slotTime } from '@/lib/appointments/rules';
import type { DoctorPeriod } from '@/lib/appointments/types';
import { clinicZoneLabel } from '@/lib/time/clinic';

/** The doctor's own book, independent of the visible appointment page and status filters. */
export function useMyDaySlots(date: string | null, refreshAppointments: () => void): DoctorSlotsState {
  const current = useCurrentUser();
  const slots = useDoctorSlots({ doctorSystemId: current.user?.system_id, date });
  // Include bookings made in other portals while the day view is open or the doctor is away.
  usePolling(() => {
    refreshAppointments();
    slots.refetch();
  }, 60_000, slots.enabled);
  return {
    ...slots,
    loading: current.loading || slots.loading,
    error: current.error ?? slots.error,
    refetch: current.user ? slots.refetch : current.refetch,
  };
}

function periods(ranges: DoctorPeriod[]): string {
  return ranges.map(({ start, end }) => {
    // The clinic can close at midnight of the next day.
    const until = start.slice(0, 10) === end.slice(0, 10) ? slotTime(end) : '24:00';
    return `${slotTime(start)}–${until}`;
  }).join('  ·  ');
}

const PREVIEW_COUNT = 6;

/** Free periods combine overlapping or adjacent visits that the server would allow. */
export function DoctorDayAvailability({ day, onBook }: { day: DoctorSlotsState; onBook?: () => void }) {
  const [expanded, setExpanded] = useState(false);
  if (day.error) return <Banner tone="danger" text={day.error} action={{ label: 'Retry', onPress: day.refetch }} />;
  const data = day.data;
  if (!data) return <LoadingView compact label="Checking free times…" />;

  const starts = availableClinicSlots(data).map(slot => slotTime(slot.start));
  const visible = expanded ? starts : starts.slice(0, PREVIEW_COUNT);
  const canExpand = starts.length > PREVIEW_COUNT;

  return (
    <View style={styles.body} testID="doctor-day-availability">
      <View style={styles.row}>
        <View style={styles.column}>
          <Text style={styles.label}>Working hours · {clinicZoneLabel(data.timeZone)}</Text>
          <Text style={styles.value}>{periods(data.workingPeriods) || 'No working hours'}</Text>
        </View>
        <View style={styles.column}>
          <Text style={styles.label}>Free periods</Text>
          <Text style={[styles.value, !!data.freePeriods.length && styles.free]}>
            {periods(data.freePeriods) || 'None'}
          </Text>
        </View>
      </View>
      <View style={styles.row}>
        <View style={styles.column}>
          <Text style={styles.label}>
            {starts.length} available start{starts.length === 1 ? '' : 's'} for a {data.durationMinutes}-minute consultation
          </Text>
          {visible.length > 0 && <Text style={styles.value}>{visible.join('  ·  ')}{canExpand && !expanded ? '  …' : ''}</Text>}
        </View>
        {canExpand && (
          <Button
            label={expanded ? 'Show fewer times' : 'Show all times'} variant="ghost"
            icon={expanded ? 'chevron-up' : 'chevron-down'} onPress={() => setExpanded(v => !v)}
          />
        )}
        {onBook && starts.length > 0 && <Button label="Book appointment" icon="add" onPress={onBook} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.md, paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.border },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.md },
  column: { flexGrow: 1, flexShrink: 1, flexBasis: 220, minWidth: 0, gap: space.xs },
  label: { color: colors.textMuted, fontSize: fontSize.sm, lineHeight: 19 },
  value: { color: colors.text, fontSize: fontSize.md, fontWeight: '600', fontVariant: ['tabular-nums'], lineHeight: 21 },
  free: { color: STATUS_TONES.success.fg },
});
