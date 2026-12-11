import { usePaged, type PagedState } from '@/hooks/use-paged';
import { useResource, type ResourceState } from '@/hooks/use-resource';
import {
  getGuardianClaim, listGuardianClaims, type AdminGuardianClaim, type GuardianClaimStatus,
} from '@/lib/admin/guardian-claims';

/** Guardian claims, oldest first, page by page; no status lists every claim. */
export function useAdminGuardianClaims(status: GuardianClaimStatus | undefined): PagedState<AdminGuardianClaim> {
  return usePaged<AdminGuardianClaim>(
    (page, size) => listGuardianClaims(status, page, size),
    [status],
    { keyOf: c => c.accessId, errorMessage: 'The guardian claims could not be loaded.' },
  );
}

/** One claim by grant id; nothing is requested while `accessId` is null. */
export function useAdminGuardianClaim(accessId: number | null): ResourceState<AdminGuardianClaim> {
  return useResource<AdminGuardianClaim>(
    () => getGuardianClaim(accessId as number),
    [accessId],
    { enabled: accessId != null, errorMessage: 'The guardian claim could not be loaded.' },
  );
}
