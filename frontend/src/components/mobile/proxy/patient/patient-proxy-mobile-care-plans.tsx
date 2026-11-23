import { ScrollView, StyleSheet } from 'react-native';
import { EmptyState, ErrorState, LoadingState } from '@/components/web/proxy/patient/proxy-states';
import { useCaregiverDependents } from '@/hooks/use-caregiver-dependents';
import { hasCaregiverPermission } from '@/lib/caregiver/permissions';
import { BG, ScreenHeader, useScale } from './patient-proxy-mobile-shared';
import { ProxyWebAction } from './proxy-web-action';

export default function PatientProxyMobileCarePlans({ onBack }: { onBack: () => void }) {
  const { s } = useScale();
  const { dependents, loading, error, refetch } = useCaregiverDependents();

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={{ padding: s(14), paddingBottom: s(24) }}>
      <ScreenHeader title="Care plans" sub="Care plans for your loved ones" onBack={onBack} />
      {loading ? (
        <LoadingState label="Checking which care plans are shared" />
      ) : error ? (
        <ErrorState message={error} onRetry={refetch} />
      ) : dependents.some(dependent => hasCaregiverPermission(dependent, 'CARE_PLANS')) ? (
        <ProxyWebAction destination="carePlans" label="Open care plans on the web" />
      ) : (
        <EmptyState icon="clipboard-outline" title="Care plans are not shared with you" />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: BG },
});
