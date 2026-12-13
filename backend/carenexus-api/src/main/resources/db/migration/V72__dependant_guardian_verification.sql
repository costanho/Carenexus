-- ============================================================
-- V72: a caregiver who creates a dependant gets no clinical access until an administrator verifies their guardian
-- authority (Phase 1 alignment brief, 7 Dec 2026, consent finding).
--
-- dependent_access.guardian_verification_status:
--   NULL                  the grant was not created by the caregiver (the patient granted it, or an access request was
--                         approved by the patient): no guardian claim to verify.
--   PENDING_VERIFICATION  the caregiver created the dependant. Only the basic profile (PatientPermission.PROFILE) is
--                         allowed until an administrator decides; every other permission is denied.
--   VERIFIED              an administrator accepted the claim (or it predates V72, see the backfill).
--   REJECTED              an administrator refused the claim; the grant is revoked in the same step.
-- guardian_decided_at / guardian_decided_by_system_id / guardian_decision_reason record the administrator's decision
-- (the reason is required for a rejection and shown to the caregiver).
--
-- Backfill: grants that a caregiver created before V72 (authorized_by_system_id = caregiver_system_id) stay usable and
-- are marked VERIFIED with no deciding administrator (decided_by NULL = migration). Patient-authorised grants stay NULL.
--
-- The consent ledger gains two event kinds: GUARDIAN_VERIFIED and GUARDIAN_REJECTED.
--
-- dependent_access.version (optimistic locking, JPA @Version): a decision, an edit or a revocation written from a
-- stale copy of the row fails instead of silently overwriting a newer state (for example a verification overwriting
-- a rejection). Existing rows start at 0.
-- ============================================================

ALTER TABLE dependent_access ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 0;

ALTER TABLE dependent_access ADD COLUMN IF NOT EXISTS guardian_verification_status  VARCHAR(30);
ALTER TABLE dependent_access ADD COLUMN IF NOT EXISTS guardian_decided_at           TIMESTAMPTZ;
ALTER TABLE dependent_access ADD COLUMN IF NOT EXISTS guardian_decided_by_system_id VARCHAR(20);
ALTER TABLE dependent_access ADD COLUMN IF NOT EXISTS guardian_decision_reason      VARCHAR(500);

ALTER TABLE dependent_access DROP CONSTRAINT IF EXISTS dependent_access_guardian_verification_check;
ALTER TABLE dependent_access ADD CONSTRAINT dependent_access_guardian_verification_check
    CHECK (guardian_verification_status IS NULL
           OR guardian_verification_status IN ('PENDING_VERIFICATION', 'VERIFIED', 'REJECTED'));

UPDATE dependent_access
   SET guardian_verification_status = 'VERIFIED',
       guardian_decided_at = now()
 WHERE authorized_by_system_id = caregiver_system_id
   AND guardian_verification_status IS NULL;

COMMENT ON COLUMN dependent_access.guardian_verification_status IS
    'Guardian claim of a caregiver-created dependant: NULL (not caregiver-created), PENDING_VERIFICATION (profile only '
    'until an administrator decides), VERIFIED, REJECTED (grant revoked). See V72.';
COMMENT ON COLUMN dependent_access.guardian_decided_by_system_id IS
    'Administrator who verified or rejected the guardian claim; NULL with a decision time = backfilled by V72.';

-- The administrator queue: pending claims, oldest first.
CREATE INDEX IF NOT EXISTS idx_dependent_access_guardian_status
    ON dependent_access (guardian_verification_status, authorized_date, access_id)
    WHERE guardian_verification_status IS NOT NULL;

ALTER TABLE consent_records DROP CONSTRAINT IF EXISTS consent_records_event_kind_check;
ALTER TABLE consent_records ADD CONSTRAINT consent_records_event_kind_check
    CHECK (event_kind IS NULL OR event_kind IN ('GRANTED', 'PERMISSIONS_CHANGED', 'COMMUNICATION_APPROVED',
                                                'EXTENDED', 'NARROWED', 'REVOKED', 'EXPIRED',
                                                'GUARDIAN_VERIFIED', 'GUARDIAN_REJECTED'));
