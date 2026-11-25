package com.carenexus.api.auth.controller;

import com.carenexus.api.BaseIntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import javax.sql.DataSource;
import java.sql.Connection;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Transactional(propagation = Propagation.NOT_SUPPORTED)
@TestPropertySource(properties = {
        "spring.datasource.hikari.maximum-pool-size=2",
        "spring.datasource.hikari.connection-timeout=1000"
})
class AuthRefreshPoolIntegrationTest extends BaseIntegrationTest {

    @Autowired private DataSource dataSource;
    @Autowired private JdbcTemplate jdbc;

    @Test
    void unknownTokenIsRefusedAndAuditedWithOneConnectionAvailable() throws Exception {
        // Flyway uses two connections during migration. Reserve one slot once startup is complete.
        try (Connection reserved = dataSource.getConnection()) {
            mockMvc.perform(post("/api/auth/refresh")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {"refreshToken":"synthetic-never-issued"}
                                    """))
                    .andExpect(status().isUnauthorized());
        }

        assertEquals(1, jdbc.queryForObject("""
                SELECT COUNT(*) FROM audit_log
                WHERE action = 'TOKEN_REFRESH' AND status = 'FAILURE'
                  AND system_id IS NULL AND target_system_id IS NULL
                """, Integer.class));
    }
}
