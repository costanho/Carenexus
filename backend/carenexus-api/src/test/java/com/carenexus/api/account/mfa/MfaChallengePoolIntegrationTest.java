package com.carenexus.api.account.mfa;

import com.carenexus.api.account.mfa.crypto.MfaTokens;
import com.carenexus.api.account.mfa.service.MfaErrors;
import com.carenexus.api.auth.model.User;
import com.carenexus.api.auth.support.AuthApi;
import com.carenexus.api.releasegates.CommittedIntegrationTest;
import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MvcResult;

import javax.sql.DataSource;
import java.sql.Connection;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

@TestPropertySource(properties = {
        "spring.datasource.hikari.maximum-pool-size=2",
        "spring.datasource.hikari.connection-timeout=1000",
        "spring.jpa.open-in-view=true",
        "carenexus.auth.mfa-required-roles=ADMIN"
})
class MfaChallengePoolIntegrationTest extends CommittedIntegrationTest {

    private static final String VERIFY = "/api/auth/mfa/verify";
    private static final String CONFIRM_SETUP = "/api/auth/mfa/setup/confirm";

    @Autowired private DataSource dataSource;

    @Test
    void wrongTotpCommitsEachAttemptAndAuditAndLocksTheChallenge() throws Exception {
        Enrolment enrolment = enrolPatient();
        String token = challenge(patient, "MFA");
        Map<String, String> request = Map.of("challengeToken", token, "code", MfaFixtures.wrongCode(enrolment.secret()));

        for (int attempt = 1; attempt <= 4; attempt++) {
            MvcResult rejected = postWithOneConnection(VERIFY, request);
            int expectedAttempts = attempt;
            assertAll(
                    () -> assertError(rejected, 400, MfaErrors.CODE_INVALID, MfaErrors.M1_TOTP_INVALID),
                    () -> assertEquals(expectedAttempts, attempts(token)),
                    () -> assertEquals(expectedAttempts, failureAudits(patient)));
        }

        assertError(postWithOneConnection(VERIFY, request),
                401, MfaErrors.CHALLENGE_INVALID, MfaErrors.M4_CHALLENGE_LOCKED);
        assertError(postWithOneConnection(VERIFY,
                        Map.of("challengeToken", token, "code", MfaFixtures.currentCode(enrolment.secret()))),
                401, MfaErrors.CHALLENGE_INVALID, MfaErrors.M3_CHALLENGE_EXPIRED);
        assertEquals(5, attempts(token));
        assertEquals(5, failureAudits(patient));
        assertEquals(0, sessions(patient));
    }

    @Test
    void consumedRecoveryCodeIsRefusedAndAudited() throws Exception {
        Enrolment enrolment = enrolPatient();
        String first = challenge(patient, "MFA");
        assertEquals(200, postWithOneConnection(VERIFY, Map.of(
                "challengeToken", first, "recoveryCode", enrolment.recoveryCode())).getResponse().getStatus());

        String next = challenge(patient, "MFA");
        MvcResult replay = postWithOneConnection(VERIFY, Map.of(
                "challengeToken", next, "recoveryCode", enrolment.recoveryCode()));
        assertAll(
                () -> assertError(replay, 400, MfaErrors.CODE_INVALID, MfaErrors.M2_RECOVERY_INVALID),
                () -> assertEquals(1, attempts(next)),
                () -> assertEquals(1, failureAudits(patient)),
                () -> assertEquals(1, sessions(patient)));
    }

    @Test
    void forcedSetupDenialIsRecordedAndTheSameChallengeCanThenSucceed() throws Exception {
        String token = challenge(admin, "MFA_SETUP");
        MvcResult setup = postWithOneConnection("/api/auth/mfa/setup/start", Map.of("challengeToken", token));
        assertEquals(200, setup.getResponse().getStatus());
        String secret = json(setup).path("secret").asText();

        MvcResult denied = postWithOneConnection(CONFIRM_SETUP,
                Map.of("challengeToken", token, "code", MfaFixtures.wrongCode(secret)));
        assertAll(
                () -> assertError(denied, 400, MfaErrors.CODE_INVALID, MfaErrors.M1_TOTP_INVALID),
                () -> assertEquals(1, attempts(token)),
                () -> assertEquals(1, failureAudits(admin)),
                () -> assertEquals(0, sessions(admin)));

        MvcResult confirmed = postWithOneConnection(CONFIRM_SETUP,
                Map.of("challengeToken", token, "code", MfaFixtures.currentCode(secret)));
        assertEquals(200, confirmed.getResponse().getStatus());
        JsonNode body = json(confirmed);
        assertTrue(body.path("session").path("flags").path("mfaEnabled").asBoolean());
        assertEquals(10, body.path("recoveryCodes").size());
        assertEquals(1, sessions(admin));
    }

    @Test
    void failureAuditSurvivesARejectedAttemptCommit() throws Exception {
        Enrolment enrolment = enrolPatient();
        String token = challenge(patient, "MFA");
        jdbc.execute("""
                CREATE FUNCTION reject_mfa_pool_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    RAISE EXCEPTION 'synthetic attempt commit failure';
                END;
                $$
                """);
        try {
            jdbc.execute("""
                    CREATE CONSTRAINT TRIGGER reject_mfa_pool_attempt
                    AFTER UPDATE ON mfa_challenges DEFERRABLE INITIALLY DEFERRED
                    FOR EACH ROW WHEN (NEW.attempts > OLD.attempts)
                    EXECUTE FUNCTION reject_mfa_pool_attempt()
                    """);
            MvcResult rejected = postWithOneConnection(VERIFY,
                    Map.of("challengeToken", token, "code", MfaFixtures.wrongCode(enrolment.secret())));
            assertAll(
                    () -> assertEquals(500, rejected.getResponse().getStatus()),
                    () -> assertEquals(0, attempts(token)),
                    () -> assertEquals(1, failureAudits(patient)),
                    () -> assertEquals(0, sessions(patient)));
        } finally {
            jdbc.execute("DROP TRIGGER IF EXISTS reject_mfa_pool_attempt ON mfa_challenges");
            jdbc.execute("DROP FUNCTION reject_mfa_pool_attempt()");
        }
    }

    private Enrolment enrolPatient() throws Exception {
        MvcResult setup = doPost("/api/users/me/mfa/setup", patient, null);
        assertEquals(200, setup.getResponse().getStatus());
        String secret = json(setup).path("secret").asText();
        MvcResult enabled = doPost("/api/users/me/mfa/enable", patient,
                Map.of("code", MfaFixtures.currentCode(secret)));
        assertEquals(200, enabled.getResponse().getStatus());
        MfaFixtures.forgetLastUsedStep(jdbc, patient.getSystemId());
        return new Enrolment(secret, json(enabled).path("recoveryCodes").path(0).asText());
    }

    private String challenge(User user, String type) throws Exception {
        MvcResult login = new AuthApi(mockMvc, objectMapper).login(user.getEmail(), AuthApi.FIXTURE_PASSWORD);
        assertEquals(200, login.getResponse().getStatus());
        JsonNode challenge = json(login).path("challenge");
        assertEquals(type, challenge.path("type").asText());
        return challenge.path("token").asText();
    }

    private MvcResult postWithOneConnection(String path, Map<String, String> body) throws Exception {
        // Flyway needs two connections at startup. Reserve one slot only during the request.
        try (Connection reserved = dataSource.getConnection()) {
            return mockMvc.perform(post(path)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(body)))
                    .andReturn();
        }
    }

    private void assertError(MvcResult result, int status, String code, String message) throws Exception {
        assertEquals(status, result.getResponse().getStatus());
        JsonNode body = json(result);
        assertEquals(code, body.path("code").asText());
        assertEquals(message, body.path("message").asText());
    }

    private int attempts(String token) {
        return MfaFixtures.count(jdbc, "SELECT attempts FROM mfa_challenges WHERE challenge_hash = ?",
                MfaTokens.sha256Hex(token));
    }

    private int failureAudits(User user) {
        return MfaFixtures.auditRows(jdbc, "MFA_FAILURE", user.getSystemId(), "FAILURE");
    }

    private int sessions(User user) {
        return MfaFixtures.count(jdbc, "SELECT COUNT(*) FROM refresh_tokens WHERE system_id = ?", user.getSystemId());
    }

    private record Enrolment(String secret, String recoveryCode) {
    }
}
