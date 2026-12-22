import { ScrollView, StyleSheet, Text } from 'react-native';
import { EmptyState, ErrorState, LoadingState } from '@/components/web/proxy/patient/proxy-states';
import { listDependentMedicalRecords } from '@/hooks/use-dependent-records';
import { useBookingRules } from '@/hooks/use-doctor-slots';
import { formatClinicDateTime } from '@/lib/time/clinic';
import {
  BG, TEXT, capitalize, CaregiverRecordProgress, depFirstName, depName, NotSharedState,
  ScreenHeader, SectionCard, useScale,
} from './patient-proxy-mobile-shared';
import { useScopedCaregiverRecords } from './use-scoped-caregiver-records';

export default function PatientProxyMobileMedicalRecords({ patientSystemId, onBack }: {
  patientSystemId: string;
  onBack: () => void;
}) {
  const { s } = useScale();
  const { rules: { timeZone } } = useBookingRules();
  const { depsLoading, depsError, refetchDeps, selected, records, items, notShared, hasFirstPageError } = useScopedCaregiverRecords(
    patientSystemId, 'canViewRecords',
    (patient, page, size) => listDependentMedicalRecords(patient, {}, page, size),
    [], { keyOf: row => row.recordId, errorMessage: 'Could not load medical records.' },
  );
  const visible = items.filter(row => !row.isDeleted);

  function renderBody() {
    if (depsLoading || records.loading) return <LoadingState label="Loading medical records" />;
    if (depsError) return <ErrorState message={depsError} onRetry={refetchDeps} />;
    if (!selected) return <NotSharedState title="This patient is unavailable" sub="Choose another patient above." />;
    if (notShared.length) return <NotSharedState title={`${depFirstName(selected)}’s medical records are not shared with you`} />;
    return (
      <>
        {!visible.length && !hasFirstPageError && <EmptyState icon="document-text-outline" title="No medical records yet" />}
        {visible.map(row => (
          <SectionCard key={row.recordId} title={row.title || capitalize(row.recordType)}>
            <Text style={styles.meta}>
              {[capitalize(row.recordType), row.doctorName, formatClinicDateTime(row.createdAt, '', timeZone)].filter(Boolean).join(' · ')}
            </Text>
            {!!row.description && <Text style={styles.text}>{row.description}</Text>}
            {!!row.observations && <Text style={styles.text}><Text style={styles.label}>Observations </Text>{row.observations}</Text>}
            {!!row.treatmentPlan && <Text style={styles.text}><Text style={styles.label}>Treatment plan </Text>{row.treatmentPlan}</Text>}
          </SectionCard>
        ))}
        <CaregiverRecordProgress records={records} />
      </>
    );
  }

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={{ padding: s(14), paddingBottom: s(24) }}>
      <ScreenHeader title="Medical records" sub={selected ? depName(selected) : undefined} onBack={onBack} />
      {renderBody()}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: BG },
  meta: { fontSize: 12, color: '#4B5563' },
  text: { fontSize: 14, lineHeight: 20, color: TEXT },
  label: { fontWeight: '600' },
});
