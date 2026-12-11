package com.carenexus.api.delivery.config;

import com.carenexus.api.account.email.config.AccountEmailProperties;
import com.carenexus.api.account.password.config.PasswordResetProperties;
import com.carenexus.api.common.config.EnvironmentInfo;
import com.carenexus.api.common.config.LocalProviderGuard;
import com.carenexus.api.delivery.email.EmailSender;
import com.carenexus.api.delivery.email.LocalOutboxEmailSender;
import com.carenexus.api.delivery.push.LocalOutboxPushSender;
import com.carenexus.api.delivery.push.PushSender;
import com.carenexus.api.delivery.sms.LocalOutboxSmsSender;
import com.carenexus.api.delivery.sms.SmsSender;
import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.util.Locale;

/**
 * Applies the provider-seam startup rule and requires working account email to be configured in production.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class DeliveryStartupChecks {

    private final LocalProviderGuard localProviderGuard;
    private final EnvironmentInfo environmentInfo;
    private final AccountEmailProperties accountEmailProperties;
    private final PasswordResetProperties passwordResetProperties;
    private final EmailSender emailSender;
    private final SmsSender smsSender;
    private final PushSender pushSender;

    @PostConstruct
    void check() {
        if (environmentInfo.isProduction()) {
            if (!emailSender.isConfigured() || emailSender instanceof LocalOutboxEmailSender) {
                throw new IllegalStateException("Production requires real email delivery. Set DELIVERY_EMAIL_PROVIDER=smtp.");
            }
            if (!accountEmailProperties.isRequireVerifiedEmail()) {
                throw new IllegalStateException("Production requires AUTH_REQUIRE_VERIFIED_EMAIL=true.");
            }
            if (!hasProductionWebUrl(passwordResetProperties.getWebBaseUrl())) {
                throw new IllegalStateException("Production requires a public HTTPS CARENEXUS_WEB_BASE_URL for account email links.");
            }
        }
        localProviderGuard.check("email", emailSender.providerName(), emailSender instanceof LocalOutboxEmailSender);
        localProviderGuard.check("SMS", smsSender.providerName(), smsSender instanceof LocalOutboxSmsSender);
        localProviderGuard.check("push", pushSender.providerName(), pushSender instanceof LocalOutboxPushSender);
        log.info("Outbound delivery providers: email={}, sms={}, push={}",
                emailSender.providerName(), smsSender.providerName(), pushSender.providerName());
    }

    private static boolean hasProductionWebUrl(String url) {
        try {
            URI uri = URI.create(url);
            if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getRawUserInfo() != null
                    || uri.getRawQuery() != null || uri.getRawFragment() != null) {
                return false;
            }
            String host = uri.getHost().toLowerCase(Locale.ROOT).replaceFirst("\\.$", "");
            return !"localhost".equals(host) && !host.endsWith(".localhost")
                    && !host.matches("127(?:\\.\\d{1,3}){3}") && !"[::1]".equals(host);
        } catch (IllegalArgumentException ignored) {
            return false;
        }
    }
}
