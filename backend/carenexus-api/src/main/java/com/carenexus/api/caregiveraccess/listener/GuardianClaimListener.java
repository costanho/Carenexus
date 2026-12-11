package com.carenexus.api.caregiveraccess.listener;

import com.carenexus.api.caregiveraccess.repository.GuardianClaimRepository;
import com.carenexus.api.common.event.CaregiverGrantRecordedEvent;
import com.carenexus.api.communications.notify.NotificationCategory;
import com.carenexus.api.communications.notify.NotificationCommand;
import com.carenexus.api.communications.notify.NotificationPriority;
import com.carenexus.api.communications.notify.NotificationPublisher;
import com.carenexus.api.communications.notify.NotificationTarget;
import com.carenexus.api.communications.notify.NotificationType;
import com.carenexus.api.core.model.DependentAccess;
import lombok.RequiredArgsConstructor;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * Tells every active administrator that a caregiver created a dependant and waits for guardian verification (V72).
 * Runs inside the creating transaction (plain {@code @EventListener}), so the notice exists exactly when the
 * dependant does. One notice per administrator and grant (dedupe key); no names or clinical details in the text.
 */
@Component
@RequiredArgsConstructor
public class GuardianClaimListener {

    static final String RESOURCE = "DEPENDENT_ACCESS";

    private final GuardianClaimRepository repository;
    private final NotificationPublisher notificationPublisher;

    @EventListener
    public void onGrantRecorded(CaregiverGrantRecordedEvent event) {
        if (event == null || event.accessId() == null || !CaregiverGrantRecordedEvent.GRANTED.equals(event.kind())) {
            return;
        }
        boolean pending = repository.findById(event.accessId())
                .map(grant -> DependentAccess.GUARDIAN_PENDING.equals(grant.getGuardianVerificationStatus()))
                .orElse(false);
        if (!pending) {
            return;
        }
        for (String adminSystemId : repository.findActiveAdminSystemIds()) {
            notificationPublisher.publish(NotificationCommand.builder()
                    .recipientSystemId(adminSystemId)
                    .type(NotificationType.SYSTEM)
                    .category(NotificationCategory.SYSTEM)
                    .priority(NotificationPriority.NORMAL)
                    .title("Guardian claim to verify")
                    .message("A caregiver added a dependant as their parent or legal guardian. Verify the claim "
                            + "before the caregiver can see any health information.")
                    .target(NotificationTarget.ADMIN_GUARDIAN_QUEUE)
                    .resourceType(RESOURCE)
                    .resourceId(event.accessId())
                    .actorSystemId(event.caregiverSystemId())
                    .dedupeKey("GUARDIAN_CLAIM:" + event.accessId())
                    .build());
        }
    }
}
