import { useCallback, useLayoutEffect, useRef } from 'react';
import { usePolling } from '@/hooks/use-page-active';
import { useResource } from '@/hooks/use-resource';
import { fetchDependentProfile, fetchDependents } from '@/lib/caregiver/api';
import { isGrantActive } from '@/lib/caregiver/permissions';

/** A switch in the same section needs a fresh grant before any cached health fields can be used. */
export function usePatientGrants(section: string, requestedId: string | null, enabled: boolean) {
  const grants = useResource(fetchDependents, [section, requestedId], { enabled });
  usePolling(grants.refetch, 30_000, enabled);
  const people = grants.loading || grants.error ? []
    : (grants.data ?? []).filter(d => d.patientSystemId && isGrantActive(d));
  return { ...grants, people };
}

/** The profile and health summary must discard old data on a denial or a mismatched response. */
export function usePatientProfile(patientSystemId: string, enabled = true) {
  const profile = useResource(
    () => fetchDependentProfile(patientSystemId), [patientSystemId],
    { enabled, errorMessage: 'Could not load this profile.' },
  );
  const row = profile.data;
  const unavailable = !enabled || profile.errorStatus === 403 || profile.errorStatus === 404
    || (row != null && (row.systemId !== patientSystemId
      || (row.patientSystemId != null && row.patientSystemId !== patientSystemId)));
  return { ...profile, data: unavailable || profile.error ? null : row, unavailable };
}

/** The current patient screen owns its care-team navigation, even when a thread lookup finishes late. */
export function usePatientThread(onOpen: (threadId: number) => void) {
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  return useCallback((threadId: number) => {
    if (active.current) onOpen(threadId);
  }, [onOpen]);
}
