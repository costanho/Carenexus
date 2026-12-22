import { Ionicons } from '@expo/vector-icons';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { EmptyState, ErrorState, LoadingState } from '@/components/web/proxy/patient/proxy-states';
import { Button } from '@/components/web/ui';
import { useCaregiverActivity, type CaregiverDependent } from '@/hooks/use-caregiver-dependents';
import { useBookingRules } from '@/hooks/use-doctor-slots';
import { hasCaregiverPermission, isGuardianVerificationOutstanding, type CaregiverPermission } from '@/lib/caregiver/permissions';
import { clinicNowLocal, formatClinicDateTime } from '@/lib/time/clinic';
import { MobileMessageCareTeamButton } from '../../messages/messaging-actions';
import {
  BG, BORDER, GRAY, PURPLE, TEXT, capitalize, depFirstName, depName, guardianPendingText, type IoniconsName,
  NotSharedBanner, SectionCard,
} from './patient-proxy-mobile-shared';
import { ProxyWebAction } from './proxy-web-action';

const RECORD_LINKS: { key: string; label: string; icon: IoniconsName; permission: CaregiverPermission }[] = [
  { key: 'health-summary', label: 'Health summary', icon: 'heart-outline', permission: 'RECORDS' },
  { key: 'medical-records', label: 'Medical records', icon: 'document-text-outline', permission: 'RECORDS' },
  { key: 'medications', label: 'Medications', icon: 'medical-outline', permission: 'MEDICATIONS' },
  { key: 'documents', label: 'Lab results', icon: 'flask-outline', permission: 'LAB_RESULTS' },
  { key: 'care-plans', label: 'Care plans', icon: 'clipboard-outline', permission: 'CARE_PLANS' },
];

export function PatientProxyMainDashboardMobile({ dependent, onNavigate }: {
  dependent: CaregiverDependent;
  onNavigate: (key: string) => void;
}) {
  const { rules: { timeZone } } = useBookingRules();
  const can = (permission: CaregiverPermission) => hasCaregiverPermission(dependent, permission);
  const records = RECORD_LINKS.filter(link => can(link.permission));
  const canSeeVisits = can('APPOINTMENTS');
  const canSeeConsultations = can('CONSULTATIONS');
  const { patientSystemId, patientHealthStatus } = dependent;
  const activity = useCaregiverActivity({ patientSystemId, enabled: canSeeVisits || canSeeConsultations });
  const now = clinicNowLocal(new Date(), timeZone);
  const upcoming = activity.appointments
    .filter(a => a.patientSystemId === patientSystemId && (a.status === 'SCHEDULED' || a.status === 'RESCHEDULED') && a.scheduledAt > now)
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
    .slice(0, 5);
  const consultations = activity.consultations
    .filter(c => c.patientSystemId === patientSystemId && c.status === 'COMPLETED')
    .slice(0, 3);
  const firstName = depFirstName(dependent);
  const pending = isGuardianVerificationOutstanding(dependent);

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      <SectionCard title={depName(dependent)}>
        <Text style={styles.detail}>
          {capitalize(dependent.relationship)} · {pending ? 'Profile only' : capitalize(dependent.accessLevel)}
          {can('RECORDS') && patientHealthStatus ? ` · ${capitalize(patientHealthStatus)}` : ''}
        </Text>
        {pending && <NotSharedBanner text={guardianPendingText(firstName)} />}
        <Button label="Profile and access" icon="person-outline" variant="secondary" onPress={() => onNavigate('patient-profile')} />
        <MobileMessageCareTeamButton dependent={dependent} compact />
      </SectionCard>

      {records.length > 0 && (
        <SectionCard title={`${firstName}’s records`}>
          {records.map(link => (
            <TouchableOpacity key={link.key} style={styles.link} onPress={() => onNavigate(link.key)}
              accessibilityRole="button" accessibilityLabel={`${link.label} for ${depName(dependent)}`}>
              <Ionicons name={link.icon} size={19} color={PURPLE} importantForAccessibility="no" />
              <Text style={styles.linkLabel}>{link.label}</Text>
              <Ionicons name="chevron-forward" size={16} color={GRAY} importantForAccessibility="no" />
            </TouchableOpacity>
          ))}
        </SectionCard>
      )}

      {(canSeeVisits || canSeeConsultations) && (
        activity.error ? <ErrorState compact message={activity.error} onRetry={activity.refetch} />
          : activity.loading ? <LoadingState compact label={`Loading activity for ${firstName}`} />
          : (
            <>
              {canSeeConsultations && (
                <SectionCard title="Recent consultations">
                  {consultations.length === 0 && <EmptyState compact icon="document-text-outline" title="No recent consultations" />}
                  {consultations.map(c => (
                    <View key={c.consultationId} style={styles.entry}>
                      <Text style={styles.title}>{c.chiefComplaint || c.diagnosis || 'Consultation completed'}</Text>
                      {!!c.diagnosis && c.diagnosis !== c.chiefComplaint && <Text style={styles.detail}>{c.diagnosis}</Text>}
                      <Text style={styles.detail}>
                        {[c.doctorName, formatClinicDateTime(c.completedAt ?? c.startedAt ?? c.createdAt, '', timeZone)].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                  ))}
                </SectionCard>
              )}
              {canSeeVisits && (
                <SectionCard title="Upcoming appointments">
                  {upcoming.length === 0 && <EmptyState compact icon="calendar-outline" title="No upcoming appointments" />}
                  {upcoming.map(a => (
                    <View key={a.appointmentId} style={styles.entry}>
                      <Text style={styles.title}>{a.reasonForVisit ?? 'Appointment'}</Text>
                      <Text style={styles.detail}>
                        {formatClinicDateTime(a.scheduledAt, '', timeZone)}
                        {a.durationMinutes ? ` · ${a.durationMinutes} min` : ''}
                      </Text>
                      <Text style={styles.detail}>
                        {[a.doctorName, a.type && capitalize(a.type), a.status === 'RESCHEDULED' && 'Rescheduled'].filter(Boolean).join(' · ')}
                      </Text>
                      {a.type === 'VIDEO' && <Text style={styles.detail}>Join video consultations from the CareNexus web app.</Text>}
                    </View>
                  ))}
                  <Button label="View full schedule" variant="ghost" icon="calendar-outline" onPress={() => onNavigate('schedule')} />
                </SectionCard>
              )}
            </>
          )
      )}

      <Button label="Add another loved one" icon="add" variant="secondary" fullWidth onPress={() => onNavigate('add-dependent')} />
      <ProxyWebAction destination="requests" label="Request caregiver access on the web" />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: BG },
  content: { padding: 14, paddingBottom: 24, gap: 6 },
  link: { flexDirection: 'row', minHeight: 44, alignItems: 'center', gap: 10 },
  linkLabel: { flex: 1, color: TEXT, fontSize: 14, fontWeight: '600' },
  entry: { gap: 4, borderTopColor: BORDER, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  title: { color: TEXT, fontSize: 14, fontWeight: '600' },
  detail: { color: '#4B5563', fontSize: 13, lineHeight: 19 },
});
