package com.carenexus.api.common.config;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.mock.env.MockEnvironment;

import static org.junit.jupiter.api.Assertions.*;

/**
 * EnvironmentInfo, the dev-profile startup check and the LocalProviderGuard rule (no Spring context).
 */
public class EnvironmentGuardTest {

    private static EnvironmentInfo info(String environment, String... profiles) {
        MockEnvironment spring = new MockEnvironment();
        spring.setActiveProfiles(profiles);
        EnvironmentInfo info = new EnvironmentInfo(spring, environment);
        info.validate();
        return info;
    }

    // ==================== EnvironmentInfo ====================

    @Test
    void devProfiles_areLocalDockerAndTest() {
        assertTrue(info("development", "local").isDevProfile());
        assertTrue(info("development", "docker").isDevProfile());
        assertTrue(info("development", "test").isDevProfile());
        assertFalse(info("development").isDevProfile());
        assertFalse(info("production", "prod").isDevProfile());
    }

    @Test
    void environment_isNormalised_andDefaultsToDevelopment() {
        assertEquals("production", info(" Production ").environment());
        assertEquals("staging", info("STAGING").environment());
        assertEquals("development", info("").environment());
        assertEquals("development", info(null).environment());
        assertTrue(info("production").isProduction());
        assertFalse(info("staging").isProduction());
    }

    @Test
    void unknownEnvironment_failsStartup() {
        IllegalStateException ex = assertThrows(IllegalStateException.class, () -> info("prod"));
        assertTrue(ex.getMessage().contains("carenexus.environment"));
    }

    // ==================== EnvironmentStartupChecks ====================

    @Test
    void devProfileWithProductionOrStaging_failsStartup() {
        for (String environment : new String[]{"production", "staging"}) {
            for (String profile : new String[]{"local", "docker", "test"}) {
                EnvironmentStartupChecks checks = new EnvironmentStartupChecks(info(environment, profile), "");
                IllegalStateException ex = assertThrows(IllegalStateException.class, checks::check,
                        environment + " + " + profile);
                assertTrue(ex.getMessage().contains(environment));
            }
        }
    }

    @Test
    void otherCombinations_start() {
        assertDoesNotThrow(() -> new EnvironmentStartupChecks(info("development", "local"), "").check());
        assertDoesNotThrow(() -> new EnvironmentStartupChecks(info("development", "test"), "").check());
        assertDoesNotThrow(() -> new EnvironmentStartupChecks(info("development"), "").check());
        assertDoesNotThrow(() -> new EnvironmentStartupChecks(info("staging"), "").check());
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "http://localhost:8081", "https://app.example.test,*", "https://*.example.test",
            "https://user:fixture@app.example.test", "https://app.example.test/account", "https://app.example.test?mode=test",
            "https://app.example.test#anchor", "https://app.example.test:65536", "https://app.example.test:"})
    void productionRejectsInvalidCorsOrigins(String origins) {
        startupChecks("production", origins).run(context -> {
            Throwable failure = context.getStartupFailure();
            assertNotNull(failure, "the production context accepted an invalid CORS allowlist");
            while (failure.getCause() != null) {
                failure = failure.getCause();
            }
            assertTrue(failure.getMessage().contains("CORS_ALLOWED_ORIGINS"));
        });
    }

    @Test
    void productionAcceptsConcreteHttpsOriginsAndStagingCanStillUseHttp() {
        startupChecks("production", "https://app.example.test, https://staff.example.test:8443/")
                .run(context -> assertNull(context.getStartupFailure()));
        startupChecks("staging", "http://localhost:8081")
                .run(context -> assertNull(context.getStartupFailure()));
    }

    private static ApplicationContextRunner startupChecks(String environment, String origins) {
        return new ApplicationContextRunner()
                .withUserConfiguration(EnvironmentInfo.class, EnvironmentStartupChecks.class)
                .withPropertyValues("carenexus.environment=" + environment, "carenexus.cors.allowed-origins=" + origins);
    }

    // ==================== LocalProviderGuard ====================

    @Test
    void realProvider_isAlwaysFine() {
        assertDoesNotThrow(() -> new LocalProviderGuard(info("production"), "").check("email", "smtp", false));
    }

    @Test
    void localProvider_onDevProfile_isFine() {
        assertDoesNotThrow(() -> new LocalProviderGuard(info("development", "local"), "").check("email", "local", true));
        assertDoesNotThrow(() -> new LocalProviderGuard(info("development", "test"), "").check("storage", "local", true));
    }

    @Test
    void manualApproval_scopeCannotEnableAnotherProvider() {
        LocalProviderGuard strict = new LocalProviderGuard(info("production"), "");
        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> strict.check("licence registry", "manual", true));
        assertTrue(ex.getMessage().contains("licence-registry:manual"));

        LocalProviderGuard allowed = new LocalProviderGuard(info("production"), " licence-registry:manual ");
        assertDoesNotThrow(() -> allowed.check("licence registry", "manual", true));
        assertThrows(IllegalStateException.class, () -> allowed.check("insurance-claims", "manual", true));
        assertThrows(IllegalStateException.class, () -> allowed.check("payment-gateway", "local", true));
        assertThrows(IllegalStateException.class, () -> allowed.check("file scanning", "local", true));
        assertThrows(IllegalStateException.class, () -> new LocalProviderGuard(info("production"), "email:local"));
    }

    @Test
    void localProvider_inStagingOrUnprofiledDevelopment_onlyWarns() {
        assertDoesNotThrow(() -> new LocalProviderGuard(info("staging"), "").check("sms", "local", true));
        assertDoesNotThrow(() -> new LocalProviderGuard(info("development"), "").check("sms", "local", true));
    }
}
