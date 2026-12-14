package com.carenexus.api.caregiveraccess.service;

import com.carenexus.api.auth.model.User;
import com.carenexus.api.caregiveraccess.dto.response.AdminGuardianClaimResponse;
import com.carenexus.api.caregiveraccess.repository.GuardianClaimRepository;
import com.carenexus.api.common.dto.PageParams;
import com.carenexus.api.common.dto.PageResponse;
import com.carenexus.api.common.exception.BadRequestException;
import com.carenexus.api.common.exception.ResourceNotFoundException;
import com.carenexus.api.common.service.AuthorizationService;
import com.carenexus.api.core.model.DependentAccess;
import com.carenexus.api.core.model.Patient;
import com.carenexus.api.core.service.CaregiverService;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * The administrator's guardian-claim queue (V72). A caregiver who creates a dependant gets only the dependant's basic
 * profile until an administrator verifies that they are the parent or legal guardian (see
 * PatientPermission#isGrantedBy). Every method is ADMIN only; reads are not audited (like the clinician queue),
 * decisions are audited by CaregiverService and notify the caregiver.
 *
 * <pre>
 *   PENDING_VERIFICATION -> VERIFIED  verify (optional note)
 *   PENDING_VERIFICATION -> REJECTED  reject (reason required; the grant is revoked)
 *   VERIFIED -> VERIFIED, REJECTED -> REJECTED: no-op;  VERIFIED -> REJECTED, REJECTED -> VERIFIED: 409
 * </pre>
 */
@Service
@RequiredArgsConstructor
public class GuardianClaimAdminService {

    static final String NOT_FOUND_MESSAGE = "Guardian claim not found";
    static final Set<String> STATUSES = Set.of(DependentAccess.GUARDIAN_PENDING, DependentAccess.GUARDIAN_VERIFIED,
            DependentAccess.GUARDIAN_REJECTED);

    private final GuardianClaimRepository repository;
    private final CaregiverService caregiverService;
    private final AuthorizationService authorizationService;
    private final AccessNotifications notifications;

    /**
     * Claims by status (blank = every status), oldest first.
     *
     * @throws BadRequestException for an unknown status
     */
    @Transactional(readOnly = true)
    public PageResponse<AdminGuardianClaimResponse> list(String status, Integer page, Integer size) {
        authorizationService.requireAdmin();
        String normalized = status == null || status.isBlank() ? null : status.trim().toUpperCase(Locale.ROOT);
        if (normalized != null && !STATUSES.contains(normalized)) {
            throw new BadRequestException("Invalid status. Must be PENDING_VERIFICATION, VERIFIED or REJECTED");
        }
        var pageable = PageParams.of(page, size, Sort.unsorted());
        Page<Object[]> rows = normalized == null
                ? repository.findAllClaims(pageable)
                : DependentAccess.GUARDIAN_PENDING.equals(normalized)
                        ? repository.findWaiting(pageable)
                        : repository.findByStatus(normalized, pageable);
        return PageResponse.of(rows, GuardianClaimAdminService::toResponse);
    }

    /** One claim (notification deep link). */
    @Transactional(readOnly = true)
    public AdminGuardianClaimResponse get(Integer accessId) {
        authorizationService.requireAdmin();
        return load(accessId);
    }

    @Transactional
    public AdminGuardianClaimResponse verify(Integer accessId, String note) {
        return verify(accessId, note, null);
    }

    /** As {@link #verify(Integer, String)}, with the dependant's own email for a claim whose grant ended. */
    @Transactional
    public AdminGuardianClaimResponse verify(Integer accessId, String note, String dependantEmail) {
        authorizationService.requireAdmin();
        String adminSystemId = authorizationService.currentSystemId();
        requireClaim(accessId);
        DependentAccess saved = caregiverService.verifyGuardianClaim(adminSystemId, accessId, note, dependantEmail);
        notifyDecision(saved);
        return load(accessId);
    }

    @Transactional
    public AdminGuardianClaimResponse reject(Integer accessId, String reason) {
        authorizationService.requireAdmin();
        String adminSystemId = authorizationService.currentSystemId();
        requireClaim(accessId);
        DependentAccess saved = caregiverService.rejectGuardianClaim(adminSystemId, accessId, reason);
        notifyDecision(saved);
        return load(accessId);
    }

    // ==================== HELPERS ====================

    /**
     * Tells the caregiver about an administrator's decision. A repeated call (the claim was already decided) is
     * absorbed by the notification's dedupe key; a claim verified by the V72 backfill (no administrator) notifies
     * nobody.
     */
    private void notifyDecision(DependentAccess saved) {
        if (saved.getGuardianDecidedBySystemId() != null) {
            notifications.guardianClaimDecided(saved, saved.getGuardianDecidedBySystemId());
        }
    }

    /**
     * 404 unless the id is a grant with a guardian claim (any status). Reads the status as a value only: loading the
     * entity here would make the decision's row lock return this (possibly stale) copy.
     */
    private void requireClaim(Integer accessId) {
        if (repository.findClaimStatus(accessId).isEmpty()) {
            throw new ResourceNotFoundException(NOT_FOUND_MESSAGE);
        }
    }

    private AdminGuardianClaimResponse load(Integer accessId) {
        List<Object[]> rows = repository.findClaim(accessId);
        if (rows.isEmpty() || ((DependentAccess) rows.get(0)[0]).getGuardianVerificationStatus() == null) {
            throw new ResourceNotFoundException(NOT_FOUND_MESSAGE);
        }
        return toResponse(rows.get(0));
    }

    static AdminGuardianClaimResponse toResponse(Object[] row) {
        DependentAccess d = (DependentAccess) row[0];
        User caregiver = (User) row[1];
        User dependant = (User) row[2];
        Patient patient = (Patient) row[3];
        return new AdminGuardianClaimResponse(
                d.getAccessId(),
                d.getGuardianVerificationStatus(),
                d.getRelationship(),
                d.getGuardianAttestedAt(),
                d.getAuthorizedDate(),
                d.getCaregiverSystemId(),
                name(caregiver),
                caregiver.getEmail(),
                caregiver.getPhone(),
                d.getPatientSystemId(),
                name(dependant),
                patient == null ? null : patient.getDateOfBirth(),
                patient == null ? null : patient.getGender(),
                dependant.getEmail(),
                dependant.getPasswordHash() == null,
                d.getAccessLevel(),
                d.isCurrentlyInForce(),
                d.getGuardianDecidedAt(),
                d.getGuardianDecidedBySystemId(),
                d.getGuardianDecisionReason());
    }

    private static String name(User user) {
        String first = user.getFirstName() == null ? "" : user.getFirstName().trim();
        String last = user.getLastName() == null ? "" : user.getLastName().trim();
        String full = (first + " " + last).trim();
        return full.isEmpty() ? null : full;
    }
}
