package com.carenexus.api.common.service;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Serialize changes to a doctor's availability, leave and bookings using the same transaction lock.
 * A booking also locks the patient's diary, always after the doctor. PostgreSQL releases both at commit.
 */
@Component
@RequiredArgsConstructor
@Transactional(propagation = Propagation.MANDATORY)
public class ScheduleLock {

    private final JdbcTemplate jdbc;

    public void doctor(String doctorSystemId) {
        lock("doctor:" + doctorSystemId);
    }

    public void patient(String patientSystemId) {
        lock("patient:" + patientSystemId);
    }

    private void lock(String key) {
        jdbc.queryForObject("SELECT 1 FROM pg_advisory_xact_lock(hashtext('carenexus.appointment-slot'), hashtext(?))",
                Integer.class, key);
    }
}
