package com.carenexus.api.caregiveraccess.controller;

import com.carenexus.api.caregiveraccess.dto.request.GuardianDecisionRequest;
import com.carenexus.api.caregiveraccess.dto.response.AdminGuardianClaimResponse;
import com.carenexus.api.caregiveraccess.service.GuardianClaimAdminService;
import com.carenexus.api.common.annotation.RequireAdmin;
import com.carenexus.api.common.dto.PageResponse;
import com.carenexus.api.common.dto.StandardErrors;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Guardian claims of caregiver-created dependants (V72), for administrators.
 *
 * - GET  /api/admin/guardian-claims?status=&page=&size=  claims, oldest first (paged)
 * - GET  /api/admin/guardian-claims/{accessId}            one claim (notification deep link)
 * - POST /api/admin/guardian-claims/{accessId}/verify     verify (optional note)
 * - POST /api/admin/guardian-claims/{accessId}/reject     reject with a reason (the grant is revoked)
 */
@RestController
@RequestMapping("/api/admin/guardian-claims")
@RequiredArgsConstructor
@Tag(name = "Admin: guardian claims", description = "Verify that a caregiver who created a dependant is their parent "
        + "or legal guardian before any clinical access")
public class GuardianClaimAdminController {

    private final GuardianClaimAdminService service;

    @GetMapping
    @RequireAdmin(allowFacilityAdmin = false)
    @Operation(summary = "List guardian claims",
            description = "ADMIN only. status: PENDING_VERIFICATION, VERIFIED or REJECTED (any case); absent = all. "
                    + "Oldest claim first. Not audited.")
    @StandardErrors
    @ApiResponse(responseCode = "200", description = "One page of claims")
    public ResponseEntity<PageResponse<AdminGuardianClaimResponse>> list(
            @RequestParam(required = false) String status,
            @Parameter(description = "Zero-based page; negative is treated as 0") @RequestParam(defaultValue = "0") int page,
            @Parameter(description = "Page size, clamped to 1..100") @RequestParam(defaultValue = "20") int size) {
        return ResponseEntity.ok(service.list(status, page, size));
    }

    @GetMapping("/{accessId}")
    @RequireAdmin(allowFacilityAdmin = false)
    @Operation(summary = "Get one guardian claim", description = "ADMIN only. 404 for a grant without a guardian "
            + "claim. Not audited.")
    @StandardErrors
    @ApiResponse(responseCode = "200", description = "The claim")
    public ResponseEntity<AdminGuardianClaimResponse> get(@PathVariable Integer accessId) {
        return ResponseEntity.ok(service.get(accessId));
    }

    @PostMapping("/{accessId}/verify")
    @RequireAdmin(allowFacilityAdmin = false)
    @Operation(summary = "Verify a guardian claim",
            description = "ADMIN only. PENDING_VERIFICATION -> VERIFIED: the grant's permissions take effect. A claim "
                    + "whose grant was revoked or expired before the decision can be verified too: the grant stays "
                    + "ended, the dependant's sign-in is unlocked, and a password the caregiver chose is cleared "
                    + "(sessions ended). The administrator then gives the dependant's own email (dependantEmail, 400 "
                    + "DEPENDANT_EMAIL_REQUIRED without it; 400 VALIDATION_FAILED naming dependantEmail when it is not "
                    + "a valid address of at most 150 characters): it replaces the address the caregiver entered, and "
                    + "only it gets the set-password link, never the caregiver's address. Already verified: returned "
                    + "unchanged. 409 when rejected or when the email "
                    + "belongs to another account. Audited GUARDIAN_VERIFY; consent ledger "
                    + "GUARDIAN_VERIFIED; the caregiver is notified. Body optional.")
    @StandardErrors
    @ApiResponse(responseCode = "200", description = "The claim after verification")
    public ResponseEntity<AdminGuardianClaimResponse> verify(@PathVariable Integer accessId,
                                                             @Valid @RequestBody(required = false) GuardianDecisionRequest body) {
        return ResponseEntity.ok(service.verify(accessId, body == null ? null : body.reason(),
                body == null ? null : body.dependantEmail()));
    }

    @PostMapping("/{accessId}/reject")
    @RequireAdmin(allowFacilityAdmin = false)
    @Operation(summary = "Reject a guardian claim",
            description = "ADMIN only. PENDING_VERIFICATION -> REJECTED with the reason (400 without one); the grant "
                    + "is revoked. Already rejected: returned unchanged. 409 when already verified (revoke the access "
                    + "instead). Audited GUARDIAN_REJECT; consent ledger GUARDIAN_REJECTED; the caregiver is notified "
                    + "with the reason.")
    @StandardErrors
    @ApiResponse(responseCode = "200", description = "The claim after rejection")
    public ResponseEntity<AdminGuardianClaimResponse> reject(@PathVariable Integer accessId,
                                                             @Valid @RequestBody GuardianDecisionRequest body) {
        return ResponseEntity.ok(service.reject(accessId, body.reason()));
    }
}
