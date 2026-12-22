import type { DependencyList } from 'react';
import { useCaregiverDependents } from '@/hooks/use-caregiver-dependents';
import { type DependentRecordsOptions, useDependentRecords } from '@/hooks/use-dependent-records';
import type { PageResponse } from '@/lib/api/types';
import type { CaregiverFlag } from '@/lib/caregiver/permissions';

export function useScopedCaregiverRecords<T extends { patientSystemId: string }>(
  patientSystemId: string,
  permission: CaregiverFlag,
  fetchPage: (patientSystemId: string, page: number, size: number) => Promise<PageResponse<T>>,
  filters: DependencyList,
  options?: DependentRecordsOptions<T>,
) {
  const { dependents, loading, error, refetch } = useCaregiverDependents();
  const selected = loading || error || !patientSystemId ? null
    : dependents.find(d => d.patientSystemId === patientSystemId) ?? null;
  const unavailable = !selected;
  const scope = selected ? [selected] : [];
  const records = useDependentRecords(scope, permission, fetchPage, filters, options);
  const items = selected ? records.groups.flatMap(group =>
    group.status === 'ready' && group.patientSystemId === patientSystemId
      ? group.items.filter(row => row.patientSystemId === patientSystemId)
      : []) : [];
  const notShared = records.groups.filter(group =>
    group.status === 'not-shared' || group.status === 'ended' || group.status === 'denied');
  const hasFirstPageError = records.groups.some(group => group.status === 'failed');
  const countsIncomplete = records.loading || hasFirstPageError || records.groups.some(group => group.hasMore);
  return {
    depsLoading: loading, depsError: error, refetchDeps: refetch,
    selected, unavailable, records, items, notShared, hasFirstPageError, countsIncomplete,
  };
}
