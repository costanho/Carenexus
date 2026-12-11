-- ============================================================
-- V71: care plans get their own caregiver permission (Phase 1 alignment brief, 7 Dec 2026, consent finding).
--
-- Before V71 PatientPermission.CARE_PLANS was granted by can_view_records OR can_manage_care_plan, so a patient who
-- shared medical records also shared care plans without choosing to. From V71 viewing care plans needs
-- can_view_care_plans (or can_manage_care_plan, which implies viewing, or access level FULL_ACCESS, which grants
-- every data permission as before).
--
-- Backfill decision (consent-safe, reversible): every existing patient-given grant and pending access request starts
-- with can_view_care_plans = FALSE. A caregiver who saw care plans only through can_view_records loses that view until
-- the patient turns it on. To restore the old behaviour instead, run in a later migration:
--   UPDATE dependent_access SET can_view_care_plans = TRUE WHERE can_view_records;
--
-- Exception: grants the caregiver authorised themselves (they created the dependant, authorized_by_system_id =
-- caregiver_system_id) keep what they had: can_view_care_plans = can_view_records. Such a dependant usually has no
-- sign-in (a managed account), so nobody could turn the flag back on, and a caregiver can only reduce their own grant.
--
-- FULL_ACCESS rows store every data flag TRUE (CaregiverService.normalizeFlags), so they are set TRUE here to match
-- what the application would store; their effective permissions do not change.
-- ============================================================

ALTER TABLE dependent_access ADD COLUMN IF NOT EXISTS can_view_care_plans BOOLEAN NOT NULL DEFAULT FALSE;
COMMENT ON COLUMN dependent_access.can_view_care_plans IS
    'Caregiver may view the patient''s care plans (PatientPermission.CARE_PLANS). can_manage_care_plan implies it. '
    'Separate from can_view_records since V71.';

UPDATE dependent_access SET can_view_care_plans = TRUE
 WHERE access_level = 'FULL_ACCESS' AND can_view_care_plans = FALSE;

UPDATE dependent_access SET can_view_care_plans = can_view_records
 WHERE authorized_by_system_id = caregiver_system_id AND can_view_care_plans = FALSE;

ALTER TABLE caregiver_access_requests ADD COLUMN IF NOT EXISTS can_view_care_plans BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE caregiver_access_requests SET can_view_care_plans = TRUE
 WHERE access_level = 'FULL_ACCESS' AND can_view_care_plans = FALSE;

COMMENT ON COLUMN consent_records.scope IS
    'Ledger rows: JSON snapshot {accessLevel, eleven data flags (canViewCarePlans since V71), canMessageCareTeam, '
    'canJoinCalls, messagingApproved, callsApproved, expiresAt, guardianAttested} of the grant right after the step.';
