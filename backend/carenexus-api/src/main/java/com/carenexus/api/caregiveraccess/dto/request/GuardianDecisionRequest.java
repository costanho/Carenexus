package com.carenexus.api.caregiveraccess.dto.request;

import com.carenexus.api.account.password.dto.request.ForgotPasswordRequest;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * Body of {@code POST /api/admin/guardian-claims/{accessId}/verify} (optional note) and {@code .../reject} (reason
 * required, checked by the service). Shown to the caregiver.
 */
@Schema(description = "An administrator's note or reason for a guardian-claim decision")
public record GuardianDecisionRequest(
        @Size(max = 500, message = "Reason must be at most 500 characters")
        @Schema(description = "Verify: optional note. Reject: required, shown to the caregiver in the notification",
                example = "The birth certificate names a different parent", maxLength = 500)
        String reason,
        @Size(max = 150, message = "Email must be at most 150 characters")
        @Pattern(regexp = ForgotPasswordRequest.EMAIL_REGEX, message = "Please enter a valid email address")
        @Schema(description = "Verify only, required when the caregiver's access ended and the dependant has a "
                + "password: the dependant's own email address as the administrator confirmed it. The link to set a new "
                + "password goes only there (it replaces the address the caregiver entered).",
                example = "kuda.moyo@example.com", maxLength = 150)
        String dependantEmail) {

    /**
     * The email is trimmed (a blank value counts as missing), so validation sees the value the service stores; the
     * rules are those of account emails (at most 150 characters, one @, a dot in the domain, no spaces).
     */
    public GuardianDecisionRequest {
        dependantEmail = dependantEmail == null || dependantEmail.isBlank() ? null : dependantEmail.trim();
    }

    /** A decision with a note or reason only. */
    public GuardianDecisionRequest(String reason) {
        this(reason, null);
    }
}
