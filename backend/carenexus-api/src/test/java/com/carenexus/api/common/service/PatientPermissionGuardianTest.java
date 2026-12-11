package com.carenexus.api.common.service;

import com.carenexus.api.core.model.DependentAccess;
import org.junit.jupiter.api.Test;

import java.time.Instant;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * V72: while a caregiver-created dependant's guardian claim is not verified, only PROFILE is granted, whatever the
 * access level, flags and approvals say. Verified claims and grants without a claim follow the usual rules.
 */
class PatientPermissionGuardianTest {

    private static DependentAccess fullAccess(String guardianStatus) {
        return DependentAccess.builder()
                .patientSystemId("PAT-00001").caregiverSystemId("CGV-00001").authorizedBySystemId("CGV-00001")
                .accessLevel("FULL_ACCESS")
                .canMessageCareTeam(true).messagingApprovedAt(Instant.now()).messagingApprovedBySystemId("PAT-00001")
                .canJoinCalls(true).callsApprovedAt(Instant.now()).callsApprovedBySystemId("PAT-00001")
                .guardianVerificationStatus(guardianStatus)
                .build();
    }

    @Test
    void pendingOrRejectedClaim_grantsOnlyTheProfile() {
        for (String status : new String[] {DependentAccess.GUARDIAN_PENDING, DependentAccess.GUARDIAN_REJECTED}) {
            DependentAccess access = fullAccess(status);
            assertTrue(access.isGuardianVerificationOutstanding(), status);
            for (PatientPermission permission : PatientPermission.values()) {
                if (permission == PatientPermission.PROFILE) {
                    assertTrue(permission.isGrantedBy(access), status + " " + permission);
                } else {
                    assertFalse(permission.isGrantedBy(access), status + " " + permission);
                }
            }
        }
    }

    @Test
    void verifiedClaim_andNoClaim_followTheUsualRules() {
        for (String status : new String[] {DependentAccess.GUARDIAN_VERIFIED, null}) {
            DependentAccess access = fullAccess(status);
            assertFalse(access.isGuardianVerificationOutstanding(), String.valueOf(status));
            for (PatientPermission permission : PatientPermission.values()) {
                assertTrue(permission.isGrantedBy(access), status + " " + permission);
            }
        }
    }
}
