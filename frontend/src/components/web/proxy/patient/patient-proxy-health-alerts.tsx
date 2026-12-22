import { HealthAlertsList } from '@/components/web/ai';
import {
  EmptyView, ErrorView, LoadingView, NoAccessView, Screen,
} from '@/components/web/ui';
import { useDependents } from '@/components/web/sections/proxy-dependents';
import { type CaregiverDependent, NO_ACCESS_MESSAGE } from '@/hooks/use-caregiver-dependents';
import { useSectionNav } from '@/hooks/use-section-nav';
import { effectivePermission, isGrantActive } from '@/lib/caregiver/permissions';
import type { SectionProps } from '@/lib/nav/sections';

// Health alerts for a caregiver (`/dashboard/proxy?section=health-alerts&patient=<PAT id>`): the read-only
// alerts of one loved one at a time. The loved one travels in the `patient` URL param, so notification links,
// a refresh and Back keep the selection. Alerts are part of the loved one's records: the caregiver needs the
// "view records" permission (or full access) on a grant that is still active, and the server checks the same on
// every request.

function dependentName(dependent: CaregiverDependent): string {
  return dependent.patientName?.trim() || 'Name not set';
}

export default function PatientProxyHealthAlerts(props: Partial<SectionProps>) {
  const nav = useSectionNav();
  const { hasSection } = nav;
  const navigate = props.navigate ?? nav.navigate;
  const params = props.params ?? nav.params;
  const { dependents, loading, error, refetch } = useDependents();

  const selectedId = params.patient?.trim() || null;
  const selected = selectedId ? dependents.find(d => d.patientSystemId === selectedId) : undefined;

  let body;
  if (loading) {
    body = <LoadingView label="Loading your loved ones" />;
  } else if (error && dependents.length === 0) {
    body = error === NO_ACCESS_MESSAGE
      ? <NoAccessView />
      : <ErrorView message={error} onRetry={refetch} />;
  } else if (dependents.length === 0) {
    body = (
      <EmptyView
        icon="people-outline"
        title="No loved ones linked yet"
        sub="Health alerts appear here for the people you care for."
        action={hasSection('add-dependent')
          ? { label: 'Add a loved one', icon: 'person-add-outline', onPress: () => navigate('add-dependent') }
          : undefined}
      />
    );
  } else if (!selected) {
    body = (
      <NoAccessView
        message="This person is not one of your linked patients."
        sub="Choose one of your loved ones above, or ask them to give you caregiver access."
      />
    );
  } else if (!isGrantActive(selected)) {
    body = (
      <NoAccessView
        message={`Your access to ${dependentName(selected)} has ended.`}
        sub="Ask your loved one to renew your caregiver access."
      />
    );
  } else if (!effectivePermission(selected, 'canViewRecords')) {
    body = (
      <NoAccessView
        message={`You don't have permission to see health alerts for ${dependentName(selected)}.`}
        sub="Health alerts are part of their records. Ask your loved one to allow you to view records."
      />
    );
  } else {
    body = (
      <HealthAlertsList
        // A different loved one is a different list: nothing of the previous person stays mounted.
        key={selected.patientSystemId}
        patientSystemId={selected.patientSystemId}
        noAccessMessage={`You don't have access to health alerts for ${dependentName(selected)}.`}
      />
    );
  }

  return (
    <Screen
      title="Health alerts"
      subtitle="Reminders from automated screening and results a doctor has confirmed, for the people you care for"
      theme={props.theme}
      role={props.theme ? undefined : 'proxy'}
    >
      {body}
    </Screen>
  );
}
