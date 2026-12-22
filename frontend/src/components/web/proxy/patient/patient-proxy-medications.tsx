import { type ReactNode, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useDependents } from '@/components/web/sections/proxy-dependents';
import {
  Card, EmptyView, ErrorView, LoadingView, NoAccessView, PagedList, ROLE_THEME, Screen, SectionCard, space, Tabs,
} from '@/components/web/ui';
import {
  DateSwitcher, DoseList, LinkedPrescription, parsePrescriptionFilter, PrescriptionCard, type PrescriptionFilter,
  prescriptionFilterLabel, PrescriptionStatusFilter,
} from '@/components/web/medication';
import { RemindersPanel } from '@/components/web/reminders';
import type { CaregiverDependent } from '@/lib/caregiver/types';
import { useCurrentUser } from '@/hooks/use-current-user';
import { usePatientPrescriptions } from '@/hooks/use-prescriptions';
import { useSectionNav } from '@/hooks/use-section-nav';
import { effectivePermission, isGrantActive, isGuardianVerificationOutstanding } from '@/lib/caregiver/permissions';
import { normaliseScheduleDate } from '@/lib/medication/dates';
import type { SectionProps } from '@/lib/nav/sections';
import { clinicToday } from '@/lib/time/clinic';

// The shell selects a patient. Prescriptions and doses need medication access, marking also needs care-plan
// management. Reminder types have their own permissions, so the server filters the list for the current grant.

type TabKey = 'prescriptions' | 'schedule' | 'reminders';

const TABS: readonly { key: TabKey; label: string }[] = [
  { key: 'prescriptions', label: 'Prescriptions' },
  { key: 'schedule',      label: 'Schedule' },
  { key: 'reminders',     label: 'Reminders' },
];

function toTab(value: string | undefined): TabKey {
  return value === 'schedule' || value === 'reminders' ? value : 'prescriptions';
}

const PAGE_SIZE = 10;

function positiveInt(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function nameOf(dependent: CaregiverDependent): string {
  return dependent.patientName?.trim() || 'Name not set';
}

/** The prescriptions of one linked patient, with their own loading, failed (Retry), no-access and empty states. */
function DependentPrescriptions({ dependent, filter }: { dependent: CaregiverDependent; filter: PrescriptionFilter }) {
  const name = nameOf(dependent);
  const list = usePatientPrescriptions(dependent.patientSystemId, {
    status:      filter === 'ALL' ? null : filter,
    pageSize:    PAGE_SIZE,
    patientName: name,
  });
  return (
    <SectionCard title={name} subtitle={dependent.relationship?.trim() || undefined}>
      <PagedList
        state={list}
        label={`Prescriptions of ${name}`}
        keyOf={item => item.prescription_id}
        renderItem={item => <PrescriptionCard item={item} />}
        noAccessMessage={`You don't have access to the medications of ${name}.`}
        empty={filter === 'ALL'
          ? { icon: 'medkit-outline', title: 'No prescriptions yet' }
          : { icon: 'medkit-outline', title: `No ${prescriptionFilterLabel(filter).toLowerCase()} prescriptions` }}
      />
    </SectionCard>
  );
}

export default function PatientProxyMedications({ params: paramsProp, theme }: Partial<SectionProps> = {}) {
  const nav = useSectionNav();
  // The registry may render this screen without passing the section params; the URL is the source either way.
  const params = paramsProp ?? nav.params;
  const { setParams } = nav;
  const { user } = useCurrentUser();
  const { dependents, loading, error, refetch } = useDependents();

  const today = clinicToday();
  const tab = toTab(params.tab);
  const date = normaliseScheduleDate(params.date, today);
  const filter = parsePrescriptionFilter(params.status);
  const highlightedDose = tab === 'schedule' ? positiveInt(params.id) : null;
  const linkedPrescription = params.tab ? null : positiveInt(params.id);
  const selected = dependents.find(d => d.patientSystemId === params.patient);
  const name = selected ? nameOf(selected) : 'the selected patient';

  const selectTab = useCallback((key: TabKey) => {
    // `id` means a prescription on one tab and a dose on the other, so it does not travel between them.
    setParams({ tab: key === 'prescriptions' ? undefined : key, id: undefined });
  }, [setParams]);
  const setDate = useCallback((next: string) => {
    setParams({ date: next === clinicToday() ? undefined : next, id: undefined });
  }, [setParams]);
  const setFilter = useCallback((next: PrescriptionFilter) => {
    setParams({ status: next === 'ALL' ? undefined : next });
  }, [setParams]);
  const closeLinked = useCallback(() => setParams({ id: undefined }), [setParams]);

  let content: ReactNode;
  if (loading) {
    content = <LoadingView label="Checking access…" />;
  } else if (error) {
    content = <ErrorView message={error} onRetry={refetch} />;
  } else if (!selected) {
    content = <EmptyView icon="people-outline" title="Choose a linked patient to see medications." />;
  } else if (!isGrantActive(selected)) {
    content = <NoAccessView message={`Your access to ${name} has ended.`} />;
  } else if (isGuardianVerificationOutstanding(selected)) {
    content = <NoAccessView message={`Waiting for guardian verification for ${name}.`} />;
  } else {
    const canManage = effectivePermission(selected, 'canManageCarePlan');
    let body: ReactNode;
    if (tab === 'reminders') {
      body = (
        <RemindersPanel
          patientSystemId={selected.patientSystemId}
          canManage={canManage}
          theme={theme ?? ROLE_THEME.proxy}
        />
      );
    } else if (!effectivePermission(selected, 'canViewMedications')) {
      body = (
        <NoAccessView
          message={`You don't have access to the medications of ${name}.`}
          sub="Ask your loved one to update the permissions on your caregiver access."
        />
      );
    } else if (tab === 'schedule') {
      body = (
        <>
          <Card>
            <DateSwitcher date={date} onChange={setDate} />
          </Card>
          <DoseList
            patientSystemId={selected.patientSystemId}
            personName={name}
            viewerSystemId={user?.system_id}
            canMark={canManage}
            readOnlyNote={`You can see this schedule but not mark doses. Marking needs permission to manage the care plan of ${name}.`}
            date={date}
            onDateChange={setDate}
            showDateSwitcher={false}
            highlightScheduleId={highlightedDose}
            onMarkDenied={refetch}
          />
        </>
      );
    } else {
      body = (
        <>
          {linkedPrescription !== null ? (
            <Card>
              <LinkedPrescription prescriptionId={linkedPrescription} patientSystemId={selected.patientSystemId} onClose={closeLinked} />
            </Card>
          ) : null}
          <PrescriptionStatusFilter value={filter} onChange={setFilter} />
          <DependentPrescriptions dependent={selected} filter={filter} />
        </>
      );
    }

    content = (
      <>
        <Tabs tabs={TABS} active={tab} onChange={selectTab} label="Medication views" />
        <View key={`${selected.patientSystemId}-${tab}`} style={styles.panel} role="tabpanel" aria-label={TABS.find(t => t.key === tab)?.label}>
          {body}
        </View>
      </>
    );
  }

  return (
    <Screen title="Medications" subtitle={`Prescriptions for ${name}`} theme={theme ?? ROLE_THEME.proxy}>
      {content}
    </Screen>
  );
}

const styles = StyleSheet.create({
  panel: { gap: space.lg, minWidth: 0 },
});
