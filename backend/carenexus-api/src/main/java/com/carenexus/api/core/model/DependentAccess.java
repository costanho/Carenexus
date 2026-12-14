package com.carenexus.api.core.model;

import jakarta.persistence.*;
import lombok.*;

import java.time.Instant;
import java.time.LocalDateTime;

@Entity
@Table(name = "dependent_access")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class DependentAccess {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "access_id")
    private Integer accessId;

    @Column(name = "patient_system_id", nullable = false, length = 20)
    private String patientSystemId;

    @Column(name = "caregiver_system_id", nullable = false, length = 20)
    private String caregiverSystemId;

    @Column(name = "authorized_by_system_id", length = 20)
    private String authorizedBySystemId;

    @Column(name = "relationship", nullable = false, length = 80)
    @Builder.Default
    private String relationship = "caregiver";

    @Column(name = "access_level", nullable = false, length = 20)
    @Builder.Default
    private String accessLevel = "VIEW_ONLY";

    @Column(name = "can_view_records", nullable = false)
    @Builder.Default
    private Boolean canViewRecords = false;

    @Column(name = "can_view_appointments", nullable = false)
    @Builder.Default
    private Boolean canViewAppointments = false;

    @Column(name = "can_view_medications", nullable = false)
    @Builder.Default
    private Boolean canViewMedications = false;

    @Column(name = "can_view_lab_results", nullable = false)
    @Builder.Default
    private Boolean canViewLabResults = false;

    @Column(name = "can_view_care_plans", nullable = false)
    @Builder.Default
    private Boolean canViewCarePlans = false;

    @Column(name = "can_view_imaging", nullable = false)
    @Builder.Default
    private Boolean canViewImaging = false;

    @Column(name = "can_message_care_team", nullable = false)
    @Builder.Default
    private Boolean canMessageCareTeam = false;

    @Column(name = "can_view_consultations", nullable = false)
    @Builder.Default
    private Boolean canViewConsultations = false;

    @Column(name = "can_schedule_appointments", nullable = false)
    @Builder.Default
    private Boolean canScheduleAppointments = false;

    @Column(name = "can_manage_care_plan", nullable = false)
    @Builder.Default
    private Boolean canManageCarePlan = false;

    /** View the patient's invoices, payments and insurance claims (PatientPermission.BILLING). */
    @Column(name = "can_view_billing", nullable = false)
    @Builder.Default
    private Boolean canViewBilling = false;

    /** Pay invoices and manage payment methods and claims for the patient (PatientPermission.MANAGE_BILLING). */
    @Column(name = "can_manage_billing", nullable = false)
    @Builder.Default
    private Boolean canManageBilling = false;

    /** Requested permission to join video calls; effective only with the patient's approval (calls_approved_*). */
    @Column(name = "can_join_calls", nullable = false)
    @Builder.Default
    private Boolean canJoinCalls = false;

    /** Patient approval of can_message_care_team (approved_by must be the patient, see V15 CHECKs). */
    @Column(name = "messaging_approved_at", columnDefinition = "timestamptz")
    private Instant messagingApprovedAt;

    @Column(name = "messaging_approved_by_system_id", length = 20)
    private String messagingApprovedBySystemId;

    /** Patient approval of can_join_calls (approved_by must be the patient, see V15 CHECKs). */
    @Column(name = "calls_approved_at", columnDefinition = "timestamptz")
    private Instant callsApprovedAt;

    @Column(name = "calls_approved_by_system_id", length = 20)
    private String callsApprovedBySystemId;

    /**
     * When the caregiver who created this dependent attested to being the patient's parent or legal guardian (V43).
     * Required for a managed dependent (no sign-in details); null when not attested. Cleared when the patient
     * re-grants a revoked row.
     */
    @Column(name = "guardian_attested_at", columnDefinition = "timestamptz")
    private Instant guardianAttestedAt;

    /**
     * Guardian claim of a caregiver-created dependant (V72): null when the grant was not created by the caregiver,
     * {@link #GUARDIAN_PENDING} until an administrator decides (only PatientPermission.PROFILE is allowed meanwhile),
     * {@link #GUARDIAN_VERIFIED} or {@link #GUARDIAN_REJECTED} (the grant is revoked in the same step).
     */
    @Column(name = "guardian_verification_status", length = 30)
    private String guardianVerificationStatus;

    /** When an administrator verified or rejected the guardian claim (V72). */
    @Column(name = "guardian_decided_at", columnDefinition = "timestamptz")
    private Instant guardianDecidedAt;

    /** The administrator who decided the guardian claim; null with a decision time = backfilled by V72. */
    @Column(name = "guardian_decided_by_system_id", length = 20)
    private String guardianDecidedBySystemId;

    /** The administrator's reason (required for a rejection; shown to the caregiver). */
    @Column(name = "guardian_decision_reason", length = 500)
    private String guardianDecisionReason;

    /** Optimistic lock (V72): a write from a stale copy of the row fails instead of overwriting a newer state. */
    @Version
    @Column(name = "version", nullable = false)
    private Long version;

    @Column(name = "authorized_date", nullable = false)
    private LocalDateTime authorizedDate;

    @Column(name = "expires_at")
    private LocalDateTime expiresAt;

    @Column(name = "revoked_at")
    private LocalDateTime revokedAt;

    /** Set by CaregiverAccessExpirySweeper once a lapsed grant's conversation memberships were ended (V22). */
    @Column(name = "expiry_processed_at")
    private LocalDateTime expiryProcessedAt;

    @Column(name = "is_active", nullable = false)
    @Builder.Default
    private Boolean isActive = true;

    public static final String GUARDIAN_PENDING = "PENDING_VERIFICATION";
    public static final String GUARDIAN_VERIFIED = "VERIFIED";
    public static final String GUARDIAN_REJECTED = "REJECTED";

    /**
     * True while a caregiver-created dependant's guardian claim is not verified (pending or rejected): every
     * permission except the basic profile is denied (see PatientPermission#isGrantedBy).
     */
    public boolean isGuardianVerificationOutstanding() {
        return guardianVerificationStatus != null && !GUARDIAN_VERIFIED.equals(guardianVerificationStatus);
    }

    /** True while the grant is in force right now: active, not revoked and not past its end date. */
    public boolean isCurrentlyInForce() {
        return Boolean.TRUE.equals(isActive) && revokedAt == null
                && (expiresAt == null || expiresAt.isAfter(LocalDateTime.now()));
    }

    @PrePersist
    protected void onCreate() {
        authorizedDate = LocalDateTime.now();
    }
}
