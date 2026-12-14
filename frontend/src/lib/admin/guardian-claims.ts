import { z } from 'zod';
import type { StatusTone } from '@/components/web/ui';
import { fetchPage } from '@/lib/api/paged';
import type { PageResponse } from '@/lib/api/types';
import { api } from '@/lib/auth/auth.interceptor';
import { EMAIL_MAX_LENGTH, EMAIL_REGEX } from '@/lib/validation/auth-schemas';

// Guardian claims (V72): a caregiver who creates a dependant claims to be the dependant's parent or legal guardian.
// Until an administrator verifies the claim the caregiver sees only the dependant's profile. Rejecting it ends the
// caregiver's access. Endpoints: /api/admin/guardian-claims (ADMIN only, not facility administrators).

export const GUARDIAN_CLAIM_STATUSES = ['PENDING_VERIFICATION', 'VERIFIED', 'REJECTED'] as const;
export type GuardianClaimStatus = typeof GUARDIAN_CLAIM_STATUSES[number];

export const GUARDIAN_CLAIM_STATUS_LABEL: Record<GuardianClaimStatus, string> = {
  PENDING_VERIFICATION: 'Waiting for verification',
  VERIFIED:             'Verified',
  REJECTED:             'Rejected',
};

export function isGuardianClaimStatus(value: unknown): value is GuardianClaimStatus {
  return typeof value === 'string' && (GUARDIAN_CLAIM_STATUSES as readonly string[]).includes(value);
}

export interface AdminGuardianClaim {
  accessId:            number;
  status:              GuardianClaimStatus;
  relationship:        string | null;
  /** When the caregiver attested to being the parent or legal guardian; null for dependants created with sign-in details. */
  guardianAttestedAt:  string | null;
  createdAt:           string | null;
  caregiverSystemId:   string;
  caregiverName:       string | null;
  caregiverEmail:      string | null;
  caregiverPhone:      string | null;
  patientSystemId:     string;
  patientName:         string | null;
  patientDateOfBirth:  string | null;
  patientGender:       string | null;
  /** Where the set-password link goes when a claim whose grant ended is verified. */
  patientEmail:        string | null;
  /** True while the dependant's account has no password (the caregiver manages it). */
  managed:             boolean;
  accessLevel:         string | null;
  grantActive:         boolean;
  decidedAt:           string | null;
  /** Null with a decision time: an existing grant the V72 migration marked verified. */
  decidedBySystemId:   string | null;
  decisionReason:      string | null;
}

export function guardianClaimState(claim: Pick<AdminGuardianClaim, 'status' | 'decidedBySystemId' | 'decidedAt' | 'grantActive'>): { label: string; tone: StatusTone } {
  if (claim.status === 'PENDING_VERIFICATION') {
    return claim.grantActive
      ? { label: 'Waiting for verification', tone: 'warning' }
      : { label: 'Waiting (access ended)', tone: 'warning' };
  }
  if (claim.status === 'REJECTED') return { label: 'Rejected, access ended', tone: 'danger' };
  if (!claim.decidedBySystemId && claim.decidedAt) return { label: 'Verified (existing dependant)', tone: 'success' };
  return { label: 'Verified', tone: 'success' };
}

/** "Rudo Moyo", or the system id when the row carries no name. */
export function claimCaregiverName(claim: Pick<AdminGuardianClaim, 'caregiverName' | 'caregiverSystemId'>): string {
  return claim.caregiverName?.trim() || claim.caregiverSystemId;
}

export function claimPatientName(claim: Pick<AdminGuardianClaim, 'patientName' | 'patientSystemId'>): string {
  return claim.patientName?.trim() || claim.patientSystemId;
}

export const rejectGuardianClaimSchema = z.object({
  reason: z.string().trim()
    .min(1, 'Enter the reason. The caregiver sees it.')
    .max(500, 'The reason must be at most 500 characters'),
});
export type RejectGuardianClaimValues = z.infer<typeof rejectGuardianClaimSchema>;

/** The dependant's own email, asked for when verifying a claim whose grant ended (the backend requires it). */
/** The rules of account emails (as the API checks `dependantEmail`): at most 150 characters, one @, a dot in the domain. */
export const verifyEndedClaimSchema = z.object({
  dependantEmail: z.string().trim()
    .min(1, 'Enter the dependant\'s own email address.')
    .max(EMAIL_MAX_LENGTH, `Email must be at most ${EMAIL_MAX_LENGTH} characters`)
    .regex(EMAIL_REGEX, 'Enter a valid email address'),
});

/** The API's answer when verifying needs the dependant's own email (the caregiver's access has ended). */
export const DEPENDANT_EMAIL_REQUIRED_CODE = 'DEPENDANT_EMAIL_REQUIRED';

/** Shown on the email field when the caregiver's access ended while the administrator had the claim open. */
export const ENDED_MEANWHILE_MESSAGE =
  'The caregiver\'s access ended while you had this claim open. Enter the dependant\'s own email address to verify it.';
export type VerifyEndedClaimValues = z.infer<typeof verifyEndedClaimSchema>;

/**
 * True when verifying needs the dependant's own email: the caregiver's access ended and the dependant has a password
 * the caregiver chose. The link to set a new one goes only to the address the administrator enters.
 */
export function needsDependantEmail(claim: Pick<AdminGuardianClaim, 'grantActive' | 'managed'>): boolean {
  return !claim.grantActive && !claim.managed;
}

/** Shown wherever a claim can be decided. */
export const GUARDIAN_CLAIM_STATEMENT =
  'Verify only when you have confirmed that the caregiver is the parent or legal guardian, for example from a birth '
  + 'certificate or a court order. Until then the caregiver sees only the dependant\'s profile. Rejecting ends their access.';

// ─── API ──────────────────────────────────────────────────────────────────────

/** GET /api/admin/guardian-claims: oldest first; no status = every claim. */
export function listGuardianClaims(status: GuardianClaimStatus | undefined, page: number, size?: number): Promise<PageResponse<AdminGuardianClaim>> {
  return fetchPage<AdminGuardianClaim>('/api/admin/guardian-claims', page, size, { status });
}

/** GET /api/admin/guardian-claims/{accessId}: one claim (notification deep link). */
export async function getGuardianClaim(accessId: number): Promise<AdminGuardianClaim> {
  const { data } = await api.get<AdminGuardianClaim>(`/api/admin/guardian-claims/${accessId}`);
  return data;
}

/** POST /api/admin/guardian-claims/{accessId}/verify: the note is optional and kept with the decision. */
export async function verifyGuardianClaim(
  accessId: number, note?: string, dependantEmail?: string,
): Promise<AdminGuardianClaim> {
  const body: { reason?: string; dependantEmail?: string } = {};
  if (note?.trim()) body.reason = note.trim();
  if (dependantEmail?.trim()) body.dependantEmail = dependantEmail.trim();
  const { data } = await api.post<AdminGuardianClaim>(`/api/admin/guardian-claims/${accessId}/verify`, body);
  return data;
}

/** POST /api/admin/guardian-claims/{accessId}/reject: ends the caregiver's access; the reason is shown to them. */
export async function rejectGuardianClaim(accessId: number, reason: string): Promise<AdminGuardianClaim> {
  const { data } = await api.post<AdminGuardianClaim>(`/api/admin/guardian-claims/${accessId}/reject`, { reason });
  return data;
}

/**
 * True while the claim needs a decision: every pending claim, also one whose grant ended meanwhile. The dependant's
 * own sign-in stays locked while a claim is open, so an ended claim is decided to unlock (verify) or keep it locked
 * (reject); verifying does not bring the caregiver's access back.
 */
export function isClaimDecidable(claim: Pick<AdminGuardianClaim, 'status'>): boolean {
  return claim.status === 'PENDING_VERIFICATION';
}

/** Shown on a pending claim whose grant ended (revoked or expired) before a decision. */
export const ENDED_CLAIM_NOTE =
  'The caregiver\'s access ended before a decision. The dependant\'s own account stays locked until you decide. '
  + 'Verifying unlocks it without giving the caregiver access again: a password the caregiver chose is cleared and '
  + 'the dependant gets a link to set their own, at an email address you confirm with them (not the one the '
  + 'caregiver entered). Rejecting keeps it locked.';

/** The confirmation before verifying a claim. */
export function verifyConfirmText(
  claim: Pick<AdminGuardianClaim, 'grantActive' | 'managed'>, dependantEmail?: string,
): string {
  if (claim.grantActive) {
    return 'The caregiver gets the access they chose when they added the dependant: records and the other permissions, '
      + 'not just the profile. Verify only after checking their proof of guardianship.';
  }
  const signIn = claim.managed
    ? 'The dependant has no password yet, so no link is sent.'
    : `The password the caregiver chose is cleared and a link to set a new one goes only to ${dependantEmail ?? 'the address you entered'}.`;
  return `The caregiver's access already ended and stays ended. Verifying unlocks the dependant's own account. ${signIn}`;
}

/** The message after a claim was verified. */
export function verifiedNotice(
  claim: Pick<AdminGuardianClaim, 'grantActive' | 'managed'>, dependantEmail?: string,
): string {
  if (claim.grantActive) return 'The claim was verified. The caregiver was told and now has the access they chose.';
  return 'The claim was verified. The caregiver\'s access stays ended.'
    + (!claim.managed && dependantEmail ? ` A link to set their own password was sent to ${dependantEmail}.` : '');
}

/** Number of claims waiting for verification (for the admin home overview). */
export async function countPendingGuardianClaims(): Promise<number> {
  const page = await listGuardianClaims('PENDING_VERIFICATION', 0, 1);
  return page.totalElements;
}
