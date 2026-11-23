package com.carenexus.api.releasegates;

import com.carenexus.api.auth.support.AuthApi;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

@TestPropertySource(properties = "carenexus.auth.enforce-current-legal=true")
class LegalEnforcementReleaseGateTest extends CommittedIntegrationTest {

    @Test
    void pendingAcceptanceBlocksProtectedProfileButKeepsAccountStepsAvailable() throws Exception {
        AuthApi api = new AuthApi(mockMvc, objectMapper);
        String token = json(api.login(patient.getEmail(), "password123")).path("tokens").path("accessToken").asText();
        String profile = "/api/profile/user/" + patient.getSystemId();

        assertAcceptanceRequired(api, profile, token);
        assertEquals(200, api.me(token).getResponse().getStatus());
        assertEquals(200, api.send(get("/api/legal/current"), null, token).getResponse().getStatus());
        assertEquals(200, api.send(get("/api/users/me/legal"), null, token).getResponse().getStatus());
        assertEquals(200, api.send(get("/api/users/me/data-export"), null, token).getResponse().getStatus());

        accept(api, token, "TERMS", "1");
        assertAcceptanceRequired(api, profile, token);
        accept(api, token, "PRIVACY", "1");
        assertEquals(200, api.send(get(profile), null, token).getResponse().getStatus());

        jdbc.update("""
                INSERT INTO legal_documents (doc_type, version, title, content_md, effective_at)
                SELECT doc_type, '2', title, '# Updated terms', effective_at + interval '1 second'
                FROM legal_documents WHERE doc_type = 'TERMS' AND version = '1'
                """);

        assertAcceptanceRequired(api, profile, token);
        accept(api, token, "TERMS", "2");
        assertEquals(200, api.send(get(profile), null, token).getResponse().getStatus());
    }

    private void assertAcceptanceRequired(AuthApi api, String profile, String token) throws Exception {
        var denied = api.send(get(profile), null, token);
        assertEquals(403, denied.getResponse().getStatus());
        assertEquals("LEGAL_ACCEPTANCE_REQUIRED", json(denied).path("code").asText());
    }

    private static void accept(AuthApi api, String token, String type, String version) throws Exception {
        var result = api.send(post("/api/users/me/legal/accept"), Map.of("docType", type, "version", version), token);
        assertEquals(201, result.getResponse().getStatus());
    }
}
