package com.carenexus.api.delivery.config;

import com.carenexus.api.account.email.config.AccountEmailConfig;
import com.carenexus.api.account.email.config.AccountEmailProperties;
import com.carenexus.api.account.password.config.PasswordResetProperties;
import com.carenexus.api.common.config.EnvironmentInfo;
import com.carenexus.api.common.config.LocalProviderGuard;
import com.carenexus.api.delivery.DeliveryException;
import com.carenexus.api.delivery.Redaction;
import com.carenexus.api.delivery.email.DisabledEmailSender;
import com.carenexus.api.delivery.email.EmailMessage;
import com.carenexus.api.delivery.email.EmailSender;
import com.carenexus.api.delivery.email.LocalOutboxEmailSender;
import com.carenexus.api.delivery.email.SmtpEmailSender;
import com.carenexus.api.delivery.push.DisabledPushSender;
import com.carenexus.api.delivery.push.LocalOutboxPushSender;
import com.carenexus.api.delivery.push.PushMessage;
import com.carenexus.api.delivery.push.PushSender;
import com.carenexus.api.delivery.push.PushTarget;
import com.carenexus.api.delivery.sms.DisabledSmsSender;
import com.carenexus.api.delivery.sms.LocalOutboxSmsSender;
import com.carenexus.api.delivery.sms.SmsMessage;
import com.carenexus.api.delivery.sms.SmsSender;
import com.carenexus.api.delivery.push.ExpoPushReceipts;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.mock.env.MockEnvironment;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Provider selection and the startup rule of the delivery seam, without a Spring context.
 */
class DeliveryConfigTest {

    private final ExpoPushReceipts receipts = org.mockito.Mockito.mock(ExpoPushReceipts.class);
    private final DeliveryConfig config = new DeliveryConfig();

    private static DeliveryProperties properties(String email, String sms, String push) {
        DeliveryProperties properties = new DeliveryProperties();
        properties.getEmail().setProvider(email);
        properties.getSms().setProvider(sms);
        properties.getPush().setProvider(push);
        return properties;
    }

    private DeliveryStartupChecks checks(String environment, String allowedLocalProviders, DeliveryProperties properties,
                                         AccountEmailProperties accountProperties, String... profiles) {
        MockEnvironment spring = new MockEnvironment();
        spring.setActiveProfiles(profiles);
        EnvironmentInfo info = new EnvironmentInfo(spring, environment);
        return new DeliveryStartupChecks(new LocalProviderGuard(info, allowedLocalProviders), info, accountProperties,
                new PasswordResetProperties(45, "https://app.example.test"),
                config.emailSender(properties), config.smsSender(properties), config.pushSender(properties, receipts));
    }

    private DeliveryStartupChecks checks(String environment, DeliveryProperties properties, String... profiles) {
        return checks(environment, "", properties, new AccountEmailProperties(), profiles);
    }

    // ==================== SELECTION ====================

    @Test
    void localIsTheDefaultOnEveryChannel() {
        DeliveryProperties defaults = new DeliveryProperties();

        EmailSender email = config.emailSender(defaults);
        SmsSender sms = config.smsSender(defaults);
        PushSender push = config.pushSender(defaults, receipts);

        assertInstanceOf(LocalOutboxEmailSender.class, email);
        assertInstanceOf(LocalOutboxSmsSender.class, sms);
        assertInstanceOf(LocalOutboxPushSender.class, push);
        assertEquals("local", email.providerName());
        assertEquals("local", sms.providerName());
        assertEquals("local", push.providerName());
        assertTrue(email.isConfigured() && sms.isConfigured() && push.isConfigured());
        assertEquals(5, defaults.getMaxAttempts());
        assertEquals(200, defaults.getBatchSize());
    }

    @Test
    void disabledSelectsTheDisabledSender_perChannel() {
        DeliveryProperties properties = properties(" Disabled ", "local", "DISABLED");

        EmailSender email = config.emailSender(properties);
        PushSender push = config.pushSender(properties, receipts);

        assertInstanceOf(DisabledEmailSender.class, email);
        assertInstanceOf(LocalOutboxSmsSender.class, config.smsSender(properties));
        assertInstanceOf(DisabledPushSender.class, push);
        assertEquals("disabled", email.providerName());
        assertFalse(email.isConfigured());
        assertFalse(push.isConfigured());
        assertInstanceOf(DisabledSmsSender.class, config.smsSender(properties("local", "disabled", "local")));
    }

    @Test
    void aBlankProviderMeansLocal() {
        DeliveryProperties properties = properties("", null, "  ");

        assertInstanceOf(LocalOutboxEmailSender.class, config.emailSender(properties));
        assertInstanceOf(LocalOutboxSmsSender.class, config.smsSender(properties));
        assertInstanceOf(LocalOutboxPushSender.class, config.pushSender(properties, receipts));
    }

    @Test
    void anUnknownProvider_failsStartup_insteadOfFallingBackToLocal() {
        IllegalStateException email = assertThrows(IllegalStateException.class,
                () -> config.emailSender(properties("ses", "local", "local")));
        assertTrue(email.getMessage().contains("carenexus.delivery.email.provider"));
        assertTrue(email.getMessage().contains("'ses'"));
        assertThrows(IllegalStateException.class, () -> config.smsSender(properties("local", "twilio", "local")));
        assertThrows(IllegalStateException.class, () -> config.pushSender(properties("local", "local", "lcoal"), receipts));
    }

    @Test
    void aConfiguredSmtpRelaySelectsARealSender() {
        DeliveryProperties settings = smtpProperties();
        EmailSender sender = config.emailSender(settings);

        assertInstanceOf(SmtpEmailSender.class, sender);
        assertEquals("smtp", sender.providerName());
        assertTrue(sender.isConfigured());

        settings.getEmail().getSmtp().setHost("");
        IllegalStateException incomplete = assertThrows(IllegalStateException.class, () -> config.emailSender(settings));
        assertTrue(incomplete.getMessage().contains("carenexus.delivery.email.smtp.host"));
    }

    // ==================== SENDERS ====================

    @Test
    void localSenders_acceptEveryMessage_andAnswerWithALocalId() {
        assertEquals("local-42", new LocalOutboxEmailSender().send(
                new EmailMessage("john.doe@example.com", "Subject", "Body", "delivery-test", "42")).providerMessageId());
        assertEquals("local-43", new LocalOutboxSmsSender().send(
                new SmsMessage("+263771234567", "Text", "delivery-test", "43")).providerMessageId());
        assertEquals("local-44", new LocalOutboxPushSender().send(new PushMessage("PAT-00001",
                List.of(new PushTarget("IOS", "device-token")), "Title", "Text", Map.of(), "44")).providerMessageId());
    }

    @Test
    void disabledSenders_refuseToSend() {
        DeliveryException email = assertThrows(DeliveryException.class, () -> new DisabledEmailSender().send(
                new EmailMessage("john.doe@example.com", "Subject", "Body", null, "1")));
        assertEquals("Provider disabled", email.getMessage());
        assertFalse(email.isRetryable());
        assertThrows(DeliveryException.class, () -> new DisabledSmsSender().send(
                new SmsMessage("+263771234567", "Text", null, "2")));
        assertThrows(DeliveryException.class, () -> new DisabledPushSender().send(new PushMessage("PAT-00001",
                List.of(), "Title", "Text", Map.of(), "3")));
    }

    @Test
    void messagesNeverPrintTheirTextAddressOrTokens() {
        String email = new EmailMessage("john.doe@example.com", "Secret subject", "Secret body", "delivery-test", "42").toString();
        assertFalse(email.contains("john.doe"));
        assertFalse(email.contains("Secret"));
        assertTrue(email.contains("j***@example.com"));

        String sms = new SmsMessage("+263771234567", "Secret text", "delivery-test", "43").toString();
        assertFalse(sms.contains("+26377123"));
        assertFalse(sms.contains("Secret"));
        assertTrue(sms.contains("***4567"));

        String push = new PushMessage("PAT-00001", List.of(new PushTarget("IOS", "secret-device-token")), "Secret title",
                "Secret text", Map.of("k", "secret-value"), "44").toString();
        assertFalse(push.contains("secret"));
        assertFalse(push.contains("Secret"));
        assertFalse(new PushTarget("IOS", "secret-device-token").toString().contains("secret"));
    }

    @Test
    void redaction_masksAddresses() {
        assertEquals("j***@example.com", Redaction.maskEmail(" john.doe@example.com "));
        assertEquals("***", Redaction.maskEmail("not-an-address"));
        assertEquals("***", Redaction.maskEmail("@example.com"));
        assertEquals("-", Redaction.maskEmail(null));
        assertEquals("-", Redaction.maskEmail(" "));
        assertEquals("***4567", Redaction.maskPhone("+263771234567"));
        assertEquals("***", Redaction.maskPhone("12345"));
        assertEquals("-", Redaction.maskPhone(null));
    }

    // ==================== STARTUP RULE ====================

    @Test
    void localSenders_startOnDeveloperProfiles_andOnStaging() {
        DeliveryProperties defaults = new DeliveryProperties();
        assertDoesNotThrow(() -> checks("development", defaults, "local").check());
        assertDoesNotThrow(() -> checks("development", defaults, "test").check());
        assertDoesNotThrow(() -> checks("staging", defaults).check(), "staging only warns");
    }

    @Test
    void productionRequiresARealEmailSenderEvenWhenAnUnrelatedManualProviderIsApproved() {
        DeliveryProperties defaults = new DeliveryProperties();

        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> checks("production", "insurance-claims:manual", defaults, new AccountEmailProperties()).check());
        assertTrue(ex.getMessage().contains("email"));
    }

    @Test
    void productionCannotDisableEmailDelivery() {
        DeliveryProperties disabled = properties("disabled", "disabled", "disabled");

        assertDoesNotThrow(() -> checks("staging", disabled).check());
        assertThrows(IllegalStateException.class, () -> checks("production", disabled).check());
    }

    @Test
    void productionRequiresVerifiedEmailSignIn() {
        DeliveryProperties settings = smtpProperties();
        AccountEmailProperties accounts = new AccountEmailProperties();
        assertDoesNotThrow(() -> checks("production", "", settings, accounts).check());

        accounts.setRequireVerifiedEmail(false);
        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> checks("production", "", settings, accounts).check());
        assertTrue(ex.getMessage().contains("AUTH_REQUIRE_VERIFIED_EMAIL"));
    }

    @Test
    void productionRequiresAnHttpsOriginForAccountEmailLinks() {
        new ApplicationContextRunner()
                .withUserConfiguration(DeliveryConfig.class, DeliveryStartupChecks.class, EnvironmentInfo.class,
                        LocalProviderGuard.class, AccountEmailConfig.class, PasswordResetProperties.class)
                .withBean(ExpoPushReceipts.class, () -> receipts)
                .withPropertyValues(
                        "carenexus.environment=production",
                        "carenexus.delivery.email.provider=smtp",
                        "carenexus.delivery.email.smtp.host=relay.example.test",
                        "carenexus.delivery.email.smtp.username=account",
                        "carenexus.delivery.email.smtp.password=test password",
                        "carenexus.delivery.email.smtp.from=noreply@example.test",
                        "carenexus.delivery.sms.provider=disabled",
                        "carenexus.delivery.push.provider=disabled")
                .run(context -> {
                    Throwable failure = context.getStartupFailure();
                    assertNotNull(failure);
                    assertInstanceOf(IllegalStateException.class, failure.getCause());
                    assertTrue(failure.getCause().getMessage().contains("CARENEXUS_WEB_BASE_URL"));
                });
    }

    @Test
    void productionKeepsTheIndependentSmsAndPushProviderGuards() {
        DeliveryProperties settings = smtpProperties();
        settings.getSms().setProvider("local");
        IllegalStateException sms = assertThrows(IllegalStateException.class,
                () -> checks("production", settings).check());
        assertTrue(sms.getMessage().contains("SMS"));

        settings.getSms().setProvider("disabled");
        settings.getPush().setProvider("local");
        IllegalStateException push = assertThrows(IllegalStateException.class,
                () -> checks("production", settings).check());
        assertTrue(push.getMessage().contains("push"));
    }

    private static DeliveryProperties smtpProperties() {
        DeliveryProperties settings = properties("SMTP", "disabled", "disabled");
        DeliveryProperties.Smtp smtp = settings.getEmail().getSmtp();
        smtp.setHost("relay.example.test");
        smtp.setUsername("account");
        smtp.setPassword("test password");
        smtp.setFrom("noreply@example.test");
        return settings;
    }
}
