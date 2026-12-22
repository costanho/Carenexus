import { useEffect, useMemo } from 'react';
import { usePolling } from '@/hooks/use-page-active';
import { type SectionNav, useSectionNav } from '@/hooks/use-section-nav';
import { onSignedOut } from '@/lib/auth/auth.events';
import { isGrantActive } from '@/lib/caregiver/permissions';
import type { SectionParamsInput } from '@/lib/nav/sections';
import { DEPENDENTS_FRESH_MS, recheckPatientAccess, useDependents } from '../sections/proxy-dependents';
import { registry } from '../sections/proxy.sections';

const patientSections = new Set([
  'dashboard', 'patient-profile', 'appointments', 'medications', 'care-plans',
  'documents-results', 'health-summary', 'health-alerts', 'billing',
]);

// Account screens and the inbox have no patient parameter. Remember the last choice only in this session.
let lastPatient: string | undefined;
onSignedOut(() => { lastPatient = undefined; });

export function usePatientView() {
  const base = useSectionNav(registry);
  const { dependents, loading, error, refetch } = useDependents();
  const scoped = patientSections.has(base.section);
  usePolling(refetch, DEPENDENTS_FRESH_MS, scoped);
  const patients = useMemo(() => dependents.filter(d => isGrantActive(d)), [dependents]);
  const requested = scoped ? base.params.patient?.trim() : undefined;
  // A stale link must never fall through to someone else's chart. ID-only links require an explicit choice.
  const needsPatient = scoped && !requested && !!base.params.id;
  const patient = requested || (needsPatient ? undefined : lastPatient ?? patients[0]?.patientSystemId);
  const selected = patients.find(d => d.patientSystemId === patient);

  const { setParams } = base;
  useEffect(() => {
    if (!scoped || !selected) return;
    lastPatient = selected.patientSystemId;
    if (!requested) setParams({ patient: selected.patientSystemId });
  }, [scoped, selected, requested, setParams]);

  const nav = useMemo<SectionNav>(() => {
    const carry = (key: string, params?: SectionParamsInput) =>
      patientSections.has(key) && patient && !params?.patient && !params?.id
        ? { ...params, patient } : params;
    const destination = (key: string, params?: SectionParamsInput) => {
      const target = carry(key, params);
      if (patientSections.has(key) && target?.patient && target.patient !== patient) recheckPatientAccess();
      return target;
    };
    return {
      ...base,
      params: scoped && selected ? { ...base.params, patient: selected.patientSystemId } : base.params,
      navigate: (key, params) => base.navigate(key, destination(key, params)),
      replace: (key, params) => base.replace(key, destination(key, params)),
      href: (key, params) => base.href(key, carry(key, params)),
    };
  }, [base, scoped, selected, patient]);

  // Retain the section and tab, never a previous patient's record, date, booking draft or action.
  function switchPatient(next: string) {
    if (next === selected?.patientSystemId || !patients.some(d => d.patientSystemId === next)) return;
    recheckPatientAccess();
    base.replace(base.section, { patient: next, tab: base.params.tab });
  }

  return { nav, scoped, patients, selected, switchPatient, loading, error, refetch, needsPatient };
}
