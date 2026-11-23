package com.carenexus.api.common.config;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Restricts local providers in production. Only explicitly selected manual workflows, persistent volume
 * storage and reviewed rule tables can be approved. Test delivery, payment simulation and the test
 * scanner remain unavailable in production.
 */
@Component
@Slf4j
public class LocalProviderGuard {

    private static final Set<String> APPROVABLE = Set.of(
            "licence-registry:manual", "insurance-claims:manual", "file-storage:local",
            "risk-detection:rules", "medication-interactions:rules");

    private final EnvironmentInfo environmentInfo;
    private final Set<String> approvals;

    public LocalProviderGuard(EnvironmentInfo environmentInfo,
                              @Value("${carenexus.production-provider-approvals:}") String configuredApprovals) {
        this.environmentInfo = environmentInfo;
        this.approvals = Arrays.stream(configuredApprovals.split(","))
                .map(String::strip)
                .map(value -> value.toLowerCase(Locale.ROOT))
                .filter(value -> !value.isEmpty())
                .collect(Collectors.toUnmodifiableSet());
        if (!APPROVABLE.containsAll(approvals)) {
            throw new IllegalStateException("CARENEXUS_PRODUCTION_PROVIDER_APPROVALS contains an unsupported entry");
        }
    }

    /**
     * @param seam                  short seam name used in the message, for example "email", "storage", "payments"
     * @param providerName          the selected provider id, for example "local", "memory", "rules"
     * @param isLocalImplementation true when the selected implementation is the local/fake one
     * @throws IllegalStateException in production when the selected local implementation lacks approval
     */
    public void check(String seam, String providerName, boolean isLocalImplementation) {
        if (!isLocalImplementation || environmentInfo.isDevProfile()) {
            return;
        }
        if (environmentInfo.isProduction()) {
            String approval = seam.toLowerCase(Locale.ROOT).replace(' ', '-') + ":" + providerName;
            if (!approvals.contains(approval)) {
                String guidance = APPROVABLE.contains(approval)
                        ? " Add " + approval + " to CARENEXUS_PRODUCTION_PROVIDER_APPROVALS after reviewing this workflow."
                        : " Configure a production provider for this capability.";
                throw new IllegalStateException("The " + seam + " provider '" + providerName + "' cannot run in production."
                        + guidance);
            }
            log.info("Approved production provider: {} ({})", seam, providerName);
            return;
        }
        log.warn("The {} provider '{}' is a local implementation (environment: {}). Configure a real provider before launch.",
                seam, providerName, environmentInfo.environment());
    }
}
