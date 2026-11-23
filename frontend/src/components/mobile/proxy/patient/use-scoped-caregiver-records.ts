import { type DependencyList, useState } from 'react';
import { useCaregiverDependents } from '@/hooks/use-caregiver-dependents';
import { type DependentRecordsOptions, useDependentRecords } from '@/hooks/use-dependent-records';
import type { PageResponse } from '@/lib/api/types';
import type { CaregiverFlag } from '@/lib/caregiver/permissions';
import { ALL } from './patient-proxy-mobile-shared';

export function useScopedCaregiverRecords<T>(
  initialPatientId: string | undefined,
  permission: CaregiverFlag,
  fetchPage: (patientSystemId: string, page: number, size: number) => Promise<PageResponse<T>>,
  filters: DependencyList,
  options?: DependentRecordsOptions<T>,
) {
  const { dependents, loading, error, refetch } = useCaregiverDependents();
  const [who, setWho] = useState(initialPatientId ?? ALL);
  const selected = who === ALL ? null : dependents.find(d => d.patientSystemId === who) ?? null;
  const unavailable = who !== ALL && !selected;
  const scope = who === ALL ? dependents : selected ? [selected] : [];
  const records = useDependentRecords(loading || error ? [] : scope, permission, fetchPage, filters, options);
  const notShared = records.groups.filter(group =>
    group.status === 'not-shared' || group.status === 'ended' || group.status === 'denied');
  const hasFirstPageError = records.groups.some(group => group.status === 'failed');
  const countsIncomplete = records.loading || hasFirstPageError || records.groups.some(group => group.hasMore);
  return {
    dependents, depsLoading: loading, depsError: error, refetchDeps: refetch,
    who, setWho, selected, unavailable, records, notShared, hasFirstPageError, countsIncomplete,
  };
}
