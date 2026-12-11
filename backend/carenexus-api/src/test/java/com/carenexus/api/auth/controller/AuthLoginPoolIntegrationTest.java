package com.carenexus.api.auth.controller;

import com.carenexus.api.auth.service.LoginAttemptThrottle;
import com.carenexus.api.auth.support.AuthApi;
import com.carenexus.api.common.ratelimit.RateLimitProperties;
import com.carenexus.api.common.ratelimit.RateLimiter;
import com.carenexus.api.releasegates.CommittedIntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.ResultActions;

import javax.sql.DataSource;
import java.sql.Connection;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@TestPropertySource(properties = {
        "spring.datasource.hikari.maximum-pool-size=2",
        "spring.datasource.hikari.connection-timeout=1000",
        "carenexus.auth.require-verified-email=true",
        "carenexus.rate-limit.buckets.auth-login-account.limit=1"
})
class AuthLoginPoolIntegrationTest extends CommittedIntegrationTest {

    @Autowired private DataSource dataSource;
    @Autowired private RateLimitProperties rateLimitProperties;
    @Autowired private RateLimiter rateLimiter;

    @Test
    void wrongPasswordIsRefusedAndAuditedWithOneConnectionAvailable() throws Exception {
        loginWithOneConnectionAvailable("synthetic-wrong-password")
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.message").value("Invalid email or password"));

        assertDeniedLoginAudit("Invalid password");
    }

    @Test
    void unverifiedEmailIsRefusedAndAuditedWithOneConnectionAvailable() throws Exception {
        jdbc.update("UPDATE users SET email_verified_at = NULL WHERE system_id = ?", patient.getSystemId());

        loginWithOneConnectionAvailable(AuthApi.FIXTURE_PASSWORD)
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("EMAIL_NOT_VERIFIED"));

        assertDeniedLoginAudit("Email not verified");
    }

    @Test
    void lockedAccountIsRefusedAndAuditedWithOneConnectionAvailable() throws Exception {
        String email = patient.getEmail();
        rateLimitProperties.setEnabled(true);
        rateLimiter.tryAcquire(LoginAttemptThrottle.BUCKET_ACCOUNT, email);
        try {
            loginWithOneConnectionAvailable(AuthApi.FIXTURE_PASSWORD)
                    .andExpect(status().isTooManyRequests())
                    .andExpect(jsonPath("$.code").value("RATE_LIMITED"));
        } finally {
            rateLimitProperties.setEnabled(false);
            rateLimiter.reset(LoginAttemptThrottle.BUCKET_ACCOUNT, email);
        }

        assertEquals(1, jdbc.queryForObject("""
                SELECT COUNT(*) FROM audit_log
                WHERE action = 'ACCOUNT_LOCKED' AND status = 'FAILURE' AND system_id IS NULL AND target_system_id = ?
                """, Integer.class, patient.getSystemId()));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM refresh_tokens", Integer.class));
    }

    private ResultActions loginWithOneConnectionAvailable(String password) throws Exception {
        // Flyway uses two connections during migration. Reserve one slot once startup is complete.
        try (Connection reserved = dataSource.getConnection()) {
            return mockMvc.perform(post("/api/auth/login")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(objectMapper.writeValueAsString(AuthApi.credentials(patient.getEmail(), password))));
        }
    }

    private void assertDeniedLoginAudit(String reason) {
        assertEquals(1, jdbc.queryForObject("""
                SELECT COUNT(*) FROM audit_log
                WHERE action = 'LOGIN' AND status = 'FAILURE' AND system_id IS NULL AND error_message = ?
                """, Integer.class, reason));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM refresh_tokens", Integer.class));
    }
}
