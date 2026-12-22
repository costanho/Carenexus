import { StyleSheet, Text, View } from 'react-native';
import { CarePlanList, CarePlanStatusFilter } from '@/components/web/careplans';
import {
  ariaLevel, colors, EmptyView, ErrorView, fontSize, LoadingView, NoAccessView, Screen, space,
} from '@/components/web/ui';
import { useDependents } from '@/components/web/sections/proxy-dependents';
import type { CaregiverDependent } from '@/lib/caregiver/types';
import { useCarePlanBoard, useDependentCarePlans } from '@/hooks/use-care-plans';
import { useSectionNav } from '@/hooks/use-section-nav';
import { isGrantActive } from '@/lib/caregiver/permissions';
import { toCarePlanStatus, toPatientSystemId, toPlanId } from '@/lib/careplans/rules';
import type { CarePlanStatus } from '@/lib/careplans/types';
import { ROLE_THEME, type SectionProps } from '@/lib/nav/sections';

// Only the selected patient's grant controls this screen. Deep links must match the same patient.

function dependentName(dependent: CaregiverDependent): string {
  return dependent.patientName?.trim() || 'Your loved one';
}

function DependentCarePlans({ dependent, status, openId, onOpenChange }: {
  dependent: CaregiverDependent;
  status:    CarePlanStatus | null;
  openId:    number | null;
  onOpenChange: (planId: number | null) => void;
}) {
  const name = dependentName(dependent);
  const active = isGrantActive(dependent);
  const { plans, canView, canManage } = useDependentCarePlans(dependent, { status });
  const board = useCarePlanBoard(plans, openId, {
    patientSystemId: dependent.patientSystemId,
    enabled: canView,
  });

  const access = !active ? 'Your access has ended'
    : !canView ? 'Your access does not include care plans'
    : canManage ? 'You can view care plans and update goal progress'
    : 'You can view care plans';
  const relationship = dependent.relationship?.trim();

  return (
    <View style={styles.person}>
      <View style={styles.personHead}>
        <Text style={styles.personName} accessibilityRole="header" {...ariaLevel(2)}>{name}</Text>
        <Text style={styles.personSub}>{relationship ? `${relationship}  ·  ${access}` : access}</Text>
      </View>

      {!active ? (
        <NoAccessView
          compact
          message={`Your access to ${name} has ended.`}
          sub="Ask them, or whoever manages their account, to renew your access if you still help with their care."
        />
      ) : !canView ? (
        <NoAccessView
          compact
          message={`Your access to ${name} does not include care plans.`}
          sub="Care plans are shared separately from records. Ask them to turn on viewing care plans or managing the care plan."
        />
      ) : (
        <CarePlanList
          board={board}
          onOpenChange={onOpenChange}
          headingLevel={3}
          label={`Care plans for ${name}`}
          noAccessMessage={`You don't have access to ${name}'s care plans.`}
          empty={status
            ? { icon: 'clipboard-outline', title: 'No care plans match this filter' }
            : {
                icon: 'clipboard-outline',
                title: `No care plans for ${name}`,
                sub: 'A care plan appears here when one of their doctors writes it.',
              }}
          emptyBesideOpened={status ? { title: 'No other care plans match this filter', sub: 'Choose another status to see more care plans.' } : undefined}
          goalActor={() => (canManage ? 'caregiver' : null)}
        />
      )}
    </View>
  );
}

export default function PatientProxyCarePlans(props: Partial<SectionProps>) {
  const nav = useSectionNav();
  const params = props.params ?? nav.params;
  const theme = props.theme ?? ROLE_THEME.proxy;

  const patient = toPatientSystemId(params.patient);
  const status = toCarePlanStatus(params.status);
  const openId = toPlanId(params.id);

  const { dependents, loading, error, refetch } = useDependents();
  const selected = dependents.find(d => d.patientSystemId === patient);
  const name = selected ? dependentName(selected) : 'the selected patient';

  return (
    <Screen title="Care Plans" subtitle={`Care plans for ${name}`} theme={theme}>
      {loading ? (
        <LoadingView label="Checking access…" />
      ) : error ? (
        <ErrorView message={error} onRetry={refetch} />
      ) : !selected ? (
        <EmptyView icon="people-outline" title="Choose a linked patient to see care plans." />
      ) : (
        <>
          <View style={styles.filter}>
            <CarePlanStatusFilter
              value={status}
              onChange={next => nav.setParams({ status: next ?? undefined, id: undefined })}
            />
          </View>
          <DependentCarePlans
            key={selected.patientSystemId}
            dependent={selected}
            status={status}
            openId={openId}
            onOpenChange={id => nav.setParams({ id: id ?? undefined })}
          />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  filter: { width: '100%', maxWidth: 360 },
  person:     { gap: space.md, minWidth: 0, paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.border },
  personHead: { gap: 2, minWidth: 0 },
  personName: { fontSize: fontSize.xl, fontWeight: '700', color: colors.text },
  personSub:  { fontSize: fontSize.sm, color: colors.textMuted, lineHeight: 19 },
});
