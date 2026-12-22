package com.carenexus.api.common.service;

import com.carenexus.api.common.exception.BadRequestException;
import com.carenexus.api.common.exception.ResourceNotFoundException;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** One eligibility rule for the directory, slot lookup and booking writes. */
@Component
@RequiredArgsConstructor
public class DoctorBookingEligibility {
    public static final String LISTED = "u.is_active = TRUE AND u.role = 'DOCTOR' AND d.is_active = TRUE "
            + "AND d.verification_status = 'APPROVED'";
    private static final String QUERY = "SELECT " + LISTED
            + " FROM doctors d JOIN users u ON u.system_id = d.system_id WHERE d.system_id = ?";
    private final JdbcTemplate jdbc;

    public boolean isBookable(String doctorSystemId) {
        return check(doctorSystemId, QUERY);
    }

    /** Run after acquiring both diaries. Hold the eligibility rows until the appointment commits. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void requireBookableForUpdate(String doctorSystemId) {
        if (!check(doctorSystemId, QUERY + " FOR SHARE OF d, u")) {
            throw new BadRequestException("This doctor is not accepting appointments at the moment");
        }
    }

    private boolean check(String doctorSystemId, String query) {
        return jdbc.query(query, (rs, row) -> rs.getBoolean(1), doctorSystemId).stream().findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Doctor not found"));
    }
}
