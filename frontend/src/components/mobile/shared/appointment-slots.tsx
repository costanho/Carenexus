import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { DoctorSlotsState } from '@/hooks/use-doctor-slots';
import { slotTime } from '@/lib/appointments/rules';
import { clinicNowLocal, CLINIC_TIME_ZONE, CLINIC_ZONE_LABEL, toClinicLocal } from '@/lib/time/clinic';

/** Ignore stale responses and keep the API's exact wall-clock values for submission. */
export function availableClinicSlots(state: DoctorSlotsState, currentStart?: string) {
  if (!state.enabled || !state.data || state.loading || state.refreshing || state.error) return [];
  const zone = state.data.timeZone;
  const now = clinicNowLocal(new Date(), zone);
  const current = toClinicLocal(currentStart, zone)?.slice(0, 16);
  return state.slots.filter(slot => slot.available && slot.start > now && slot.start.slice(0, 16) !== current);
}

interface AppointmentSlotsProps {
  state: DoctorSlotsState;
  timeZone: string;
  value: string;
  onChange: (start: string) => void;
  currentStart?: string;
  disabled?: boolean;
}

export function AppointmentSlots({ state, timeZone, value, onChange, currentStart, disabled }: AppointmentSlotsProps) {
  if (!state.enabled) return <Text style={styles.hint}>Choose a doctor, date and duration to see times.</Text>;
  if (state.loading || state.refreshing) {
    return (
      <View style={styles.inline}>
        <ActivityIndicator color="#0F766E" />
        <Text accessibilityLiveRegion="polite" style={styles.hint}>Loading available times…</Text>
      </View>
    );
  }
  if (state.error) {
    return (
      <View style={styles.status}>
        <Text accessibilityRole="alert" style={styles.error}>{state.error}</Text>
        <TouchableOpacity accessibilityRole="button" onPress={state.refetch} style={styles.retry}>
          <Text style={styles.retryText}>Retry available times</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const slots = availableClinicSlots(state, currentStart);
  const zone = timeZone === CLINIC_TIME_ZONE ? CLINIC_ZONE_LABEL : timeZone;
  return (
    <View style={styles.status}>
      <Text style={styles.hint}>Clinic time ({zone})</Text>
      {slots.length === 0 ? (
        <Text style={styles.hint}>No available times on this date. Choose another date.</Text>
      ) : (
        <View style={styles.times}>
          {slots.map(slot => {
            const selected = slot.start === value;
            return (
              <TouchableOpacity
                key={slot.start}
                onPress={() => onChange(slot.start)}
                disabled={disabled}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected, disabled }}
                style={[styles.time, selected && styles.selected]}
              >
                <Text style={[styles.timeText, selected && styles.selectedText]}>{slotTime(slot.start)}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  status: { gap: 8 },
  hint: { color: '#6B7280', fontSize: 13 },
  error: { color: '#B91C1C', fontSize: 13 },
  retry: { alignSelf: 'flex-start', paddingVertical: 8 },
  retryText: { color: '#0F766E', fontWeight: '700' },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  time: { minHeight: 44, minWidth: 64, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 8, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1' },
  selected: { backgroundColor: '#0F766E', borderColor: '#0F766E' },
  timeText: { color: '#111827', fontWeight: '600', fontVariant: ['tabular-nums'] },
  selectedText: { color: '#FFFFFF' },
});
