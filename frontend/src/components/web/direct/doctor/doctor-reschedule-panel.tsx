import { ReschedulePanel } from '@/components/web/appointments/reschedule-panel';
import { Button, ErrorView, LoadingView, ROLE_THEME } from '@/components/web/ui';
import { useCurrentUser } from '@/hooks/use-current-user';
import type { ApiAppointment, ScheduleEntry } from '@/hooks/use-doctor-schedule';

/** Doctor cards on web and native use the same free starts and conflict handling as patient bookings. */
export function DoctorReschedulePanel({ entry, onDone, onClose, headingLevel = 3 }: {
  entry: ScheduleEntry;
  headingLevel?: 3 | 4;
  /** A refusal because the appointment itself changed returns the latest row with the reason. */
  onDone: (updated: ApiAppointment, refusal?: string) => void;
  onClose: () => void;
}) {
  const { user, loading, error, refetch } = useCurrentUser();
  if (loading) return <LoadingView compact label="Loading your schedule…" />;
  if (!user?.system_id) {
    return (
      <>
        <ErrorView compact message={error ?? 'Could not load your schedule.'} onRetry={refetch} />
        <Button label="Keep current time" variant="secondary" onPress={onClose} />
      </>
    );
  }

  return (
    <ReschedulePanel
      theme={ROLE_THEME.doctor}
      headingLevel={headingLevel}
      appointment={{
        appointmentId: entry.appointment_id,
        doctorSystemId: user.system_id,
        scheduledAt: entry.scheduled_at,
        durationMinutes: entry.duration_minutes,
      }}
      onDone={(latest, changed) => changed ? onDone(latest) : onClose()}
      onStale={(latest, reason) => {
        if (reason) onDone(latest, reason);
        else if (latest.scheduledAt !== entry.scheduled_at || latest.durationMinutes !== entry.duration_minutes) {
          onDone(latest, 'The appointment changed. Check the new time and duration before moving it.');
        }
      }}
      onClose={onClose}
    />
  );
}
