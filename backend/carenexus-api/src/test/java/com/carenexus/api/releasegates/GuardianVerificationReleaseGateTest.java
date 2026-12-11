package com.carenexus.api.releasegates;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MvcResult;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Release gate for V72 (Phase 1 alignment brief consent finding): a caregiver who creates a dependant gets only the
 * dependant's basic profile until an administrator verifies their guardian authority; the administrator verifies or
 * rejects the claim with a reason, audited, recorded in the consent ledger and notified to the caregiver.
 *
 * Fixtures: caregiver CGV-00001 (Sarah), patient PAT-00001, admin ADM-00001 (see CommittedIntegrationTest).
 */
class GuardianVerificationReleaseGateTest extends CommittedIntegrationTest {

    private static final String DEPENDENTS = "/api/caregiver/dependents";
    private static final String CLAIMS = "/api/admin/guardian-claims";

    private static Map<String, Object> managedDependant(String firstName) {
        Map<String, Object> body = new HashMap<>();
        body.put("firstName", firstName);
        body.put("lastName", "Moyo");
        body.put("dateOfBirth", "2018-04-02");
        body.put("gender", "FEMALE");
        body.put("relationship", "mother");
        body.put("guardianAttested", true);
        body.put("accessLevel", "FULL_ACCESS");
        return body;
    }

    private JsonNode createDependant(String firstName) throws Exception {
        MvcResult created = doPost(DEPENDENTS, caregiver, managedDependant(firstName));
        assertEquals(201, created.getResponse().getStatus(), created.getResponse().getContentAsString());
        return json(created);
    }

    private int status(MvcResult result) {
        return result.getResponse().getStatus();
    }

    private String records(String patientSystemId) {
        return "/api/medical-records?patientSystemId=" + patientSystemId + "&page=0&size=5";
    }

    private long count(String sql) {
        Long value = jdbc.queryForObject(sql, Long.class);
        return value == null ? 0 : value;
    }

    private List<String> ledgerKinds(int accessId) {
        return jdbc.queryForList("SELECT event_kind FROM consent_records WHERE access_id = ? ORDER BY consent_id",
                String.class, accessId);
    }

    @Test
    void pendingClaim_givesOnlyTheProfile_untilAnAdministratorVerifiesIt() throws Exception {
        JsonNode created = createDependant("Rudo");
        int accessId = created.path("accessId").asInt();
        String dependant = created.path("patientSystemId").asText();
        assertEquals("PENDING_VERIFICATION", created.path("guardianVerificationStatus").asText());
        assertFalse(created.path("guardianAttestedAt").isNull());

        // Pending: no clinical data, whatever FULL_ACCESS says; the basic profile still opens
        assertEquals(403, status(doGet(records(dependant), caregiver)));
        assertEquals(403, status(doGet("/api/care-plans/patient/" + dependant + "?page=0&size=1", caregiver)));
        assertEquals(403, status(doGet("/api/appointments?patientSystemId=" + dependant + "&page=0&size=5", caregiver)));
        assertEquals(200, status(doGet("/api/profile/emergency-contacts/patient/" + dependant, caregiver)));
        JsonNode mine = json(doGet(DEPENDENTS, caregiver));
        assertTrue(mine.toString().contains(dependant), "the dependant is listed for the caregiver");

        // Every active administrator is told; only administrators reach the queue
        assertEquals(1, count("SELECT COUNT(*) FROM notifications WHERE system_id = '" + admin.getSystemId()
                + "' AND target = 'ADMIN_GUARDIAN_QUEUE' AND resource_id = " + accessId));
        assertEquals(403, status(doGet(CLAIMS, caregiver)));
        assertEquals(403, status(doGet(CLAIMS, patient)));

        JsonNode queue = json(doGet(CLAIMS + "?status=pending_verification", admin));
        assertEquals(1, queue.path("totalElements").asInt(), queue.toString());
        JsonNode claim = queue.path("content").get(0);
        assertEquals(accessId, claim.path("accessId").asInt());
        assertEquals(caregiver.getEmail(), claim.path("caregiverEmail").asText());
        assertEquals("Rudo Moyo", claim.path("patientName").asText());
        assertEquals("2018-04-02", claim.path("patientDateOfBirth").asText());
        assertEquals("mother", claim.path("relationship").asText());
        assertTrue(claim.path("managed").asBoolean());
        assertFalse(claim.path("guardianAttestedAt").isNull());
        assertEquals(400, status(doGet(CLAIMS + "?status=MAYBE", admin)));

        // Verify: the grant's permissions take effect
        MvcResult verified = doPost(CLAIMS + "/" + accessId + "/verify", admin, Map.of("reason", "Birth certificate seen"));
        assertEquals(200, status(verified), verified.getResponse().getContentAsString());
        assertEquals("VERIFIED", json(verified).path("status").asText());
        assertEquals(admin.getSystemId(), json(verified).path("decidedBySystemId").asText());
        assertEquals(200, status(doGet(records(dependant), caregiver)));
        assertEquals("VERIFIED", jdbc.queryForObject(
                "SELECT guardian_verification_status FROM dependent_access WHERE access_id = ?", String.class, accessId));

        assertEquals(List.of("GRANTED", "GUARDIAN_VERIFIED"), ledgerKinds(accessId));
        assertEquals(1, count("SELECT COUNT(*) FROM audit_log WHERE action = 'GUARDIAN_VERIFY' AND system_id = '"
                + admin.getSystemId() + "' AND target_system_id = '" + caregiver.getSystemId() + "'"));
        assertEquals(1, count("SELECT COUNT(*) FROM notifications WHERE system_id = '" + caregiver.getSystemId()
                + "' AND title = 'Guardian authority verified'"));

        // Repeat: unchanged, no second notice; a verified claim cannot be rejected
        assertEquals(200, status(doPost(CLAIMS + "/" + accessId + "/verify", admin, null)));
        assertEquals(1, count("SELECT COUNT(*) FROM notifications WHERE system_id = '" + caregiver.getSystemId()
                + "' AND title = 'Guardian authority verified'"));
        assertEquals(409, status(doPost(CLAIMS + "/" + accessId + "/reject", admin, Map.of("reason", "Too late"))));
        assertEquals(403, status(doPost(CLAIMS + "/" + accessId + "/verify", caregiver, null)));
    }

    @Test
    void rejectedClaim_revokesTheGrant_withTheReasonShownToTheCaregiver() throws Exception {
        JsonNode created = createDependant("Tendai");
        int accessId = created.path("accessId").asInt();
        String dependant = created.path("patientSystemId").asText();

        assertEquals(400, status(doPost(CLAIMS + "/" + accessId + "/reject", admin, Map.of("reason", "  "))));
        MvcResult rejected = doPost(CLAIMS + "/" + accessId + "/reject", admin,
                Map.of("reason", "The documents name a different guardian"));
        assertEquals(200, status(rejected), rejected.getResponse().getContentAsString());
        JsonNode claim = json(rejected);
        assertEquals("REJECTED", claim.path("status").asText());
        assertFalse(claim.path("grantActive").asBoolean());
        assertEquals("The documents name a different guardian", claim.path("decisionReason").asText());

        assertEquals(403, status(doGet(records(dependant), caregiver)));
        assertEquals(403, status(doGet("/api/profile/emergency-contacts/patient/" + dependant, caregiver)));
        assertFalse(json(doGet(DEPENDENTS, caregiver)).toString().contains(dependant));
        assertNotNull(jdbc.queryForObject("SELECT revoked_at FROM dependent_access WHERE access_id = ?",
                java.sql.Timestamp.class, accessId));

        assertEquals(List.of("GRANTED", "GUARDIAN_REJECTED"), ledgerKinds(accessId));
        assertEquals(1, count("SELECT COUNT(*) FROM audit_log WHERE action = 'GUARDIAN_REJECT' AND system_id = '"
                + admin.getSystemId() + "'"));
        assertEquals(1, count("SELECT COUNT(*) FROM notifications WHERE system_id = '" + caregiver.getSystemId()
                + "' AND title = 'Guardian authority not verified' "
                + "AND message LIKE '%The documents name a different guardian%'"));

        // Repeat keeps the first reason; a rejected claim cannot be verified
        assertEquals("The documents name a different guardian", json(doPost(CLAIMS + "/" + accessId + "/reject",
                admin, Map.of("reason", "Another reason"))).path("decisionReason").asText());
        assertEquals(409, status(doPost(CLAIMS + "/" + accessId + "/verify", admin, null)));
        assertEquals(1, json(doGet(CLAIMS + "?status=REJECTED", admin)).path("totalElements").asInt());
    }

    @Test
    void patientAuthorisedGrants_haveNoClaim_andRetriesCreateOneClaim() throws Exception {
        var grant = grantAccess(caregiver, patient, a -> a.setCanViewRecords(true));
        assertEquals(404, status(doGet(CLAIMS + "/" + grant.getAccessId(), admin)));
        assertEquals(404, status(doPost(CLAIMS + "/" + grant.getAccessId() + "/verify", admin, null)));
        assertEquals(200, status(doGet(records(patient.getSystemId()), caregiver)), "patient grants need no claim");

        Map<String, String> key = Map.of("Idempotency-Key", "guardian-claim-0001");
        MvcResult first = doPostWithHeaders(DEPENDENTS, caregiver, managedDependant("Chipo"), key);
        MvcResult replay = doPostWithHeaders(DEPENDENTS, caregiver, managedDependant("Chipo"), key);
        assertEquals(201, status(first), first.getResponse().getContentAsString());
        assertEquals(200, status(replay));
        assertEquals(json(first).path("accessId").asInt(), json(replay).path("accessId").asInt());
        assertEquals(1, json(doGet(CLAIMS + "?status=PENDING_VERIFICATION", admin)).path("totalElements").asInt());
    }
}
