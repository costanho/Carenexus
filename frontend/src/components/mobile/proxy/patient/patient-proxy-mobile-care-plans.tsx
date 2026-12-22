import { ScrollView, StyleSheet } from 'react-native';
import { EmptyState } from '@/components/web/proxy/patient/proxy-states';
import type { CaregiverDependent } from '@/hooks/use-caregiver-dependents';
import { hasCaregiverPermission } from '@/lib/caregiver/permissions';
import { BG, depName, ScreenHeader, useScale } from './patient-proxy-mobile-shared';
import { ProxyWebAction } from './proxy-web-action';

export default function PatientProxyMobileCarePlans({ dependent, onBack }: {
  dependent: CaregiverDependent;
  onBack: () => void;
}) {
  const { s } = useScale();
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={{ padding: s(14), paddingBottom: s(24) }}>
      <ScreenHeader title="Care plans" sub={`Care plans for ${depName(dependent)}`} onBack={onBack} />
      {hasCaregiverPermission(dependent, 'CARE_PLANS') ? (
        <ProxyWebAction destination="carePlans" patientSystemId={dependent.patientSystemId} label="Open care plans on the web" />
      ) : (
        <EmptyState icon="clipboard-outline" title="Care plans are not shared with you" />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: BG },
});
