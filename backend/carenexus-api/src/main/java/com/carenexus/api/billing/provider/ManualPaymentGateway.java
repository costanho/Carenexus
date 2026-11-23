package com.carenexus.api.billing.provider;

import com.carenexus.api.billing.config.BillingProperties;

import java.math.BigDecimal;
import java.util.Map;
import java.util.Set;

/**
 * Clinic staff record payments already received through the manual ledger. This mode provides no
 * gateway transactions or webhooks.
 */
public final class ManualPaymentGateway implements PaymentGateway {

    @Override
    public String name() {
        return BillingProperties.PROVIDER_MANUAL;
    }

    @Override
    public boolean isConfigured() {
        return false;
    }

    @Override
    public Set<String> supportedMethods() {
        return Set.of();
    }

    @Override
    public InitiateResult initiate(InitiateRequest request) {
        throw unavailable();
    }

    @Override
    public RefundResult refund(String providerReference, BigDecimal amount, String currency, String idempotencyKey) {
        throw unavailable();
    }

    @Override
    public String tokenize(String method, Map<String, String> details) {
        throw unavailable();
    }

    @Override
    public WebhookEvent parseWebhook(String rawBody, Map<String, String> headers) {
        throw new InvalidWebhookSignatureException();
    }

    private static PaymentGatewayException unavailable() {
        return new PaymentGatewayException("This clinic records payments manually", false);
    }
}
