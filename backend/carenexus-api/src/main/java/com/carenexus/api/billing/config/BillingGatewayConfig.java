package com.carenexus.api.billing.config;

import com.carenexus.api.billing.provider.LocalPaymentGateway;
import com.carenexus.api.billing.provider.ManualPaymentGateway;
import com.carenexus.api.billing.provider.PaymentGateway;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Selects development simulation or the staff-operated payment ledger. An unknown provider fails startup.
 */
@Slf4j
@Configuration
public class BillingGatewayConfig {

    @Bean
    public PaymentGateway paymentGateway(BillingProperties properties, ObjectMapper objectMapper) {
        String provider = properties.getProvider();
        if (BillingProperties.PROVIDER_LOCAL.equals(provider)) {
            LocalPaymentGateway gateway = new LocalPaymentGateway(properties, objectMapper);
            log.info("Payments: local gateway selected (no money moves; online payments settle through the signed "
                    + "local callback{})", gateway.isConfigured() ? "" : ", unavailable until a webhook secret is set");
            return gateway;
        }
        if (BillingProperties.PROVIDER_MANUAL.equals(provider)) {
            return new ManualPaymentGateway();
        }
        throw new IllegalStateException("carenexus.billing.provider '" + provider + "' is not a known payment gateway; "
                + "supported: local, manual (set BILLING_PROVIDER)");
    }
}
