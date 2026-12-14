package com.carenexus.api.caregiveraccess.dto.response;

import io.swagger.v3.oas.annotations.media.Schema;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * One guardian claim for the administrator (V72): who claims to be the parent or legal guardian of which dependant,
 * what they attested and where the decision stands. Carries no clinical data.
 */
@Schema(description = "A caregiver's claim to be the parent or legal guardian of a dependant they created")
public record AdminGuardianClaimResponse(
        @Schema(description = "dependent_access id of the grant") Integer accessId,
        @Schema(description = "PENDING_VERIFICATION, VERIFIED or REJECTED") String status,
        @Schema(description = "Relationship the caregiver gave, for example mother") String relationship,
        @Schema(description = "When the caregiver attested to being the parent or legal guardian (UTC); null when the "
                + "dependant was created with their own sign-in details and no attestation") Instant guardianAttestedAt,
        @Schema(description = "When the dependant and the grant were created (clinic time)") LocalDateTime createdAt,
        @Schema(description = "Caregiver's system id") String caregiverSystemId,
        String caregiverName,
        String caregiverEmail,
        String caregiverPhone,
        @Schema(description = "Dependant's system id") String patientSystemId,
        String patientName,
        LocalDate patientDateOfBirth,
        String patientGender,
        @Schema(description = "Dependant's email address on file, as the caregiver entered it. It never gets the "
                + "set-password link of an ended claim: that goes only to the dependantEmail the administrator "
                + "confirms when verifying") String patientEmail,
        @Schema(description = "True while the dependant's account has no password (managed by the caregiver)")
        boolean managed,
        @Schema(description = "Access level and data flags requested for the dependant (take effect once verified)")
        String accessLevel,
        @Schema(description = "False once the grant is revoked or expired (always after a rejection)")
        boolean grantActive,
        Instant decidedAt,
        @Schema(description = "Administrator who decided; null with a decision time = existing grant marked verified "
                + "by the V72 migration") String decidedBySystemId,
        @Schema(description = "Note or rejection reason") String decisionReason) {
}
