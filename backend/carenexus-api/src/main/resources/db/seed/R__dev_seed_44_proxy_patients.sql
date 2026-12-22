-- DEV ONLY. Fictional histories for Sarah Dube's proxy dashboard.
-- Each new adult shares records, consultations and appointments and permits scheduling.
-- The new accounts have no password. Never attach a grant or history to an existing
-- account with a matching email. Thomas already has a grant, which we leave unchanged.
DO $$
DECLARE
    demo           RECORD;
    v_caregiver    VARCHAR(20);
    v_doctor       VARCHAR(20);
    v_patient      VARCHAR(20);
    v_number       TEXT;
    v_access       INTEGER;
    v_appointment  INTEGER;
    v_consultation INTEGER;
    v_visit        TIMESTAMP;
    v_granted      TIMESTAMP := CURRENT_DATE - INTERVAL '14 days';
BEGIN
    SELECT u.system_id INTO v_caregiver
      FROM users u JOIN caregivers g USING (system_id)
     WHERE u.email = 'sarah.dube@carenexus.com' AND u.role = 'CAREGIVER' AND u.is_active
       AND u.first_name = 'Sarah' AND u.last_name = 'Dube';
    IF v_caregiver IS NULL THEN
        RETURN;
    END IF;

    FOR demo IN
        SELECT * FROM (VALUES
            ('Nyasha', 'Moyo', 'nyasha.moyo@example.test', DATE '1979-03-18', 'FEMALE', 'cousin',
             'MONITOR', '["Breast cancer"]'::jsonb, 'james.banda@carenexus.com', 1,
             'Cancer care follow-up', 'Breast cancer',
             'Nyasha brought her oncology summary and discussed fatigue since her last visit.'),
            ('Mavis', 'Ncube', 'mavis.ncube@example.test', DATE '1952-11-04', 'FEMALE', 'aunt',
             'MONITOR', '["Cataracts"]'::jsonb, 'elizabeth.njeri@carenexus.com', 2,
             'Vision loss with cataracts', 'Bilateral cataracts',
             'Mavis described gradual vision loss in both eyes and difficulty reading labels.'),
            ('Tendai', 'Dube', 'tendai.dube@example.test', DATE '1998-08-26', 'MALE', 'brother',
             'STABLE', '[]'::jsonb, 'james.banda@carenexus.com', 3,
             'Stomach upset', 'Abdominal discomfort',
             'Tendai reported two days of stomach upset after meals. The discomfort had eased by the visit.'),
            ('Thomas', 'Dube', 'thomas.dube@carenexus.com', DATE '1958-06-10', NULL, NULL,
             NULL, NULL, 'james.banda@carenexus.com', 4,
             'Recurring headaches', 'Headache',
             'Thomas described afternoon headaches over the previous week and shared a symptom diary.')
        ) AS cases(first_name, last_name, email, dob, gender, relationship, health, conditions,
                   doctor_email, days_ago, complaint, diagnosis, notes)
    LOOP
        SELECT u.system_id INTO v_doctor
          FROM users u JOIN doctors d USING (system_id)
         WHERE u.email = demo.doctor_email AND u.role = 'DOCTOR' AND u.is_active AND d.is_active;
        CONTINUE WHEN v_doctor IS NULL;

        IF demo.email = 'thomas.dube@carenexus.com' THEN
            -- Require the original demo profile and an active grant from Thomas.
            SELECT u.system_id INTO v_patient
              FROM users u JOIN patients p USING (system_id)
              JOIN dependent_access a ON a.patient_system_id = u.system_id
             WHERE u.email = demo.email AND u.role = 'PATIENT' AND u.is_active
               AND u.first_name = demo.first_name AND u.last_name = demo.last_name AND p.date_of_birth = demo.dob
               AND a.caregiver_system_id = v_caregiver AND a.authorized_by_system_id = u.system_id
               AND a.is_active AND a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at > LOCALTIMESTAMP)
               AND (a.access_level = 'FULL_ACCESS' OR (a.can_view_consultations AND a.can_view_records));
            CONTINUE WHEN v_patient IS NULL OR EXISTS (
                SELECT 1 FROM consultations WHERE patient_system_id = v_patient AND chief_complaint = demo.complaint
            );
        ELSE
            CONTINUE WHEN EXISTS (SELECT 1 FROM users WHERE lower(email) = demo.email);
            -- V23 allocates new IDs. Skip any value already occupied by a manually inserted fixture.
            LOOP
                v_number := nextval('system_id_pat_seq')::text;
                v_patient := 'PAT-' || lpad(v_number, greatest(5, length(v_number)), '0');
                EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE system_id = v_patient);
            END LOOP;
            INSERT INTO users (system_id, first_name, last_name, email, role, email_verified_at, created_at, updated_at)
            VALUES (v_patient, demo.first_name, demo.last_name, demo.email, 'PATIENT', v_granted, v_granted, v_granted)
            ON CONFLICT DO NOTHING;
            CONTINUE WHEN NOT FOUND;

            INSERT INTO patients (system_id, date_of_birth, gender, chronic_conditions, allergies, health_status, created_at)
            VALUES (v_patient, demo.dob, demo.gender, demo.conditions, '[]', demo.health, v_granted);

            INSERT INTO dependent_access (caregiver_system_id, patient_system_id, relationship, access_level,
                                          can_view_records, can_view_consultations, can_view_appointments,
                                          can_schedule_appointments, authorized_by_system_id, authorized_date)
            VALUES (v_caregiver, v_patient, demo.relationship, 'CUSTOM', TRUE, TRUE, TRUE, TRUE, v_patient, v_granted)
            RETURNING access_id INTO v_access;

            INSERT INTO consent_records (access_id, patient_system_id, caregiver_system_id, granted_by_system_id,
                                         event_kind, consent_type, signed_date, scope)
            VALUES (v_access, v_patient, v_caregiver, v_patient, 'GRANTED', 'DATA_ACCESS', v_granted,
                    '{"accessLevel":"CUSTOM","canViewRecords":true,"canViewConsultations":true,
                      "canViewAppointments":true,"canScheduleAppointments":true,"canViewMedications":false,
                      "canViewLabResults":false,"canViewCarePlans":false,"canViewImaging":false,"canViewBilling":false,
                      "canManageCarePlan":false,"canManageBilling":false,"canMessageCareTeam":false,"canJoinCalls":false,
                      "messagingApproved":false,"callsApproved":false,"expiresAt":null,"guardianAttested":false}');
        END IF;

        -- Completed visits appear in recent updates and never occupy future slots.
        v_visit := CURRENT_DATE - demo.days_ago + TIME '10:00';
        INSERT INTO appointments (patient_system_id, doctor_system_id, scheduled_at, duration_minutes, type,
                                  status, reason_for_visit, reminder_sent, created_at, updated_at)
        VALUES (v_patient, v_doctor, v_visit, 30, 'IN_PERSON', 'COMPLETED', demo.complaint, TRUE,
                v_visit - INTERVAL '2 days', v_visit + INTERVAL '30 minutes')
        RETURNING appointment_id INTO v_appointment;

        INSERT INTO consultations (appointment_id, patient_system_id, doctor_system_id, chief_complaint,
                                   clinical_notes, diagnosis, duration_minutes, status, started_at, completed_at, created_at)
        VALUES (v_appointment, v_patient, v_doctor, demo.complaint, demo.notes, demo.diagnosis, 30, 'COMPLETED',
                v_visit, v_visit + INTERVAL '30 minutes', v_visit)
        RETURNING consultation_id INTO v_consultation;

        INSERT INTO medical_records (patient_system_id, doctor_system_id, consultation_id, record_type,
                                     source, title, description, created_at, updated_at)
        VALUES (v_patient, v_doctor, v_consultation, 'CONSULT', 'CONSULTATION', demo.complaint, demo.notes,
                v_visit + INTERVAL '30 minutes', v_visit + INTERVAL '30 minutes');
    END LOOP;
END $$;
