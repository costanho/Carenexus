package com.carenexus.api.common.event;

/**
 * Published by the admin module when an administrator starts a password reset for a user, and by caregiver access
 * when a managed dependant is invited or an ended guardian claim is verified; the account module handles it (issues
 * the set-password link).
 *
 * @param templateId the email template of the link; null = the account module picks the invitation (no password
 *                   yet) or the reset template
 */
public record AdminPasswordResetRequestedEvent(
        String targetSystemId, String adminSystemId, String templateId) {

    /** Template for the link sent after an administrator verified an ended guardian claim (V72). */
    public static final String TEMPLATE_GUARDIAN_VERIFIED = "account-password-guardian-verified";

    public AdminPasswordResetRequestedEvent(String targetSystemId, String adminSystemId) {
        this(targetSystemId, adminSystemId, null);
    }
}
