package com.carenexus.api.caregiveraccess.dto.request;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Email;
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
        @Email(message = "Enter a valid email address")
        @Size(max = 255, message = "Email must be at most 255 characters")
        @Schema(description = "Verify only, required when the caregiver's access ended and the dependant has a "
                + "password: the dependant's own email address as the administrator confirmed it. The link to set a new "
                + "password goes only there (it replaces the address the caregiver entered).",
                example = "kuda.moyo@example.com", maxLength = 255)
        String dependantEmail) {

    /** A decision with a note or reason only. */
    public GuardianDecisionRequest(String reason) {
        this(reason, null);
    }
}
