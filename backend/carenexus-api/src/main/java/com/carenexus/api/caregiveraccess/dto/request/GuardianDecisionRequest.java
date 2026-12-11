package com.carenexus.api.caregiveraccess.dto.request;

import io.swagger.v3.oas.annotations.media.Schema;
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
        String reason) {
}
