package com.carenexus.api.common.spi;

import lombok.Getter;

/** A login refusal with a reason to audit independently of the sign-in transaction. */
@Getter
public final class LoginDeniedException extends RuntimeException {

    private final String auditReason;
    private final RuntimeException rejection;

    public LoginDeniedException(String auditReason, RuntimeException rejection) {
        super(rejection.getMessage(), rejection);
        this.auditReason = auditReason;
        this.rejection = rejection;
    }
}
