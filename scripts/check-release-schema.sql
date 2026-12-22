-- Read-only acceptance check for the schema-only release database after Flyway migration.
-- Run after candidate Flyway validation with psql -X -v ON_ERROR_STOP=1 -f scripts/check-release-schema.sql.
-- Update the expected release migration when a newer migration is included in the candidate.
BEGIN READ ONLY;

DO $$
DECLARE
    unavailable text[];
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.flyway_schema_history
        WHERE NOT success
           OR script IN ('V2__insert_test_users.sql', 'V4__add_more_doctors.sql',
                         'V5__add_medication_schedules.sql', 'V6__populate_mock_data.sql',
                         'V7__update_appointment_dates_to_future.sql', 'V8__add_consultations_doc_00002.sql',
                         'V20__dev_seed_communication_approvals.sql', 'V21__dev_seed_thomas_dube_login.sql')
           OR starts_with(script, 'R__dev_seed_')
    ) THEN
        RAISE EXCEPTION 'Flyway history contains a failed migration or a development seed';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.flyway_schema_history
        WHERE version = '75' AND script = 'V75__doctor_consultation_duration.sql' AND success
    ) THEN
        RAISE EXCEPTION 'Expected release migration V75 is missing from Flyway history';
    END IF;

    SELECT ARRAY(
        SELECT name
        FROM unnest(ARRAY[
            'appointments_patient_profile_fkey', 'appointments_doctor_profile_fkey',
            'doctor_availability_consultation_minutes_check',
            'appointments_duration_minutes_check', 'consultations_patient_profile_fkey',
            'consultations_doctor_profile_fkey', 'medical_records_patient_profile_fkey',
            'medical_records_doctor_profile_fkey', 'prescriptions_patient_profile_fkey',
            'prescriptions_doctor_profile_fkey', 'lab_results_patient_profile_fkey',
            'lab_results_doctor_profile_fkey', 'lab_results_reviewed_by_profile_fkey',
            'imaging_results_patient_profile_fkey', 'imaging_results_doctor_profile_fkey',
            'imaging_results_reviewed_by_profile_fkey', 'dependent_access_patient_profile_fkey',
            'dependent_access_caregiver_profile_fkey', 'care_team_patient_profile_fkey'
        ]) AS expected(name)
        WHERE NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE connamespace = 'public'::regnamespace AND conname = expected.name AND convalidated
        )
    ) INTO unavailable;
    IF cardinality(unavailable) > 0 THEN
        RAISE EXCEPTION 'Missing or unvalidated clinical constraints: %', unavailable;
    END IF;

    SELECT ARRAY(
        SELECT name
        FROM unnest(ARRAY[
            'ux_appointments_doctor_active_slot', 'ux_appointments_patient_active_slot',
            'ux_consultations_appointment_active', 'ux_medical_records_consultation_consult',
            'ux_invoices_appointment_active', 'ux_invoices_consultation_active', 'ux_insurance_claims_open'
        ]) AS expected(name)
        WHERE NOT EXISTS (
            SELECT 1 FROM pg_index JOIN pg_class ON pg_class.oid = indexrelid
            WHERE relnamespace = 'public'::regnamespace AND relname = expected.name AND indisvalid AND indisunique
        )
    ) INTO unavailable;
    IF cardinality(unavailable) > 0 THEN
        RAISE EXCEPTION 'Missing or invalid release uniqueness indexes: %', unavailable;
    END IF;
END $$;

COMMIT;
