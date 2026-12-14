package com.carenexus.api.releasegates;

import com.carenexus.api.auth.model.User;
import com.carenexus.api.auth.repository.UserRepository;
import com.carenexus.api.account.password.PasswordTestSupport;
import com.carenexus.api.common.event.AdminPasswordResetRequestedEvent;
import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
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
    private static final String PASSWORD = "Str0ngPassw0rd!";

    @Autowired
    private UserRepository userRepository;

    /** A dependant created with sign-in details the caregiver chose (they know the password). */
    private JsonNode createDependantWithSignIn(String firstName, String email) throws Exception {
        Map<String, Object> body = managedDependant(firstName);
        body.put("email", email);
        body.put("password", PASSWORD);
        MvcResult created = doPost(DEPENDENTS, caregiver, body);
        assertEquals(201, created.getResponse().getStatus(), created.getResponse().getContentAsString());
        return json(created);
    }

    private MvcResult login(String email) throws Exception {
        return mockMvc.perform(MockMvcRequestBuilders.post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("email", email, "password", PASSWORD)))).andReturn();
    }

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
        // Reminder text is clinical (medications, follow-ups, lab reviews): refused while pending
        assertEquals(403, status(doGet("/api/reminders/patient/" + dependant, caregiver)));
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
        assertEquals(200, status(doGet("/api/reminders/patient/" + dependant, caregiver)));
        assertEquals("VERIFIED", jdbc.queryForObject(
                "SELECT guardian_verification_status FROM dependent_access WHERE access_id = ?", String.class, accessId));

        assertEquals(List.of("GRANTED", "GUARDIAN_VERIFIED"), ledgerKinds(accessId));
        assertEquals(1, count("SELECT COUNT(*) FROM audit_log WHERE action = 'GUARDIAN_VERIFY' AND system_id = '"
                + admin.getSystemId() + "' AND target_system_id = '" + caregiver.getSystemId() + "'"));
        assertEquals(1, count("SELECT COUNT(*) FROM notifications WHERE system_id = '" + caregiver.getSystemId()
                + "' AND title = 'Guardian authority verified' AND category = 'SYSTEM'"),
                "a decision cannot be muted in the caregiver's preferences");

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

    @Test
    void dependantAccount_cannotSignIn_untilTheClaimIsVerified_andNeverAfterARejection() throws Exception {
        // The caregiver chose the dependant's sign-in details, so the account stays closed while the claim is open:
        // otherwise they could read everything as the patient, or revoke and re-grant themselves without a claim.
        JsonNode pending = createDependantWithSignIn("Nyasha", "nyasha.moyo@example.com");
        int accessId = pending.path("accessId").asInt();
        MvcResult refused = login("nyasha.moyo@example.com");
        assertEquals(403, status(refused), refused.getResponse().getContentAsString());
        assertEquals("ACCOUNT_PENDING_VERIFICATION", json(refused).path("code").asText());
        assertEquals(409, status(doPost(DEPENDENTS + "/" + accessId + "/invite", caregiver,
                Map.of("email", "nyasha.moyo@example.com"))), "no invitation while pending");

        assertEquals(200, status(doPost(CLAIMS + "/" + accessId + "/verify", admin, null)));
        MvcResult allowed = login("nyasha.moyo@example.com");
        assertEquals(200, status(allowed), allowed.getResponse().getContentAsString());

        // Rejected: the account stays closed, and the patient side cannot grant the caregiver again
        JsonNode other = createDependantWithSignIn("Farai", "farai.moyo@example.com");
        int otherId = other.path("accessId").asInt();
        assertEquals(200, status(doPost(CLAIMS + "/" + otherId + "/reject", admin, Map.of("reason", "No proof"))));
        MvcResult closed = login("farai.moyo@example.com");
        assertEquals(403, status(closed), closed.getResponse().getContentAsString());
        assertEquals("ACCOUNT_REJECTED", json(closed).path("code").asText());

        User dependant = userRepository.findBySystemId(other.path("patientSystemId").asText()).orElseThrow();
        Map<String, Object> regrant = new HashMap<>();
        regrant.put("caregiverEmail", caregiver.getEmail());
        regrant.put("relationship", "mother");
        regrant.put("accessLevel", "FULL_ACCESS");
        MvcResult again = doPost("/api/patients/me/caregiver-access", dependant, regrant);
        assertEquals(409, status(again), again.getResponse().getContentAsString());
        assertEquals("REJECTED", jdbc.queryForObject(
                "SELECT guardian_verification_status FROM dependent_access WHERE access_id = ?", String.class, otherId));
        assertEquals(403, status(doGet(records(dependant.getSystemId()), caregiver)));
    }

    @Test
    void aClaimWhoseGrantEnded_staysInTheQueue_andVerifyingItHandsTheSignInToTheDependant_notTheCaregiver()
            throws Exception {
        // The caregiver's grant ends before a decision (account closed, revoked or expired). The dependant's own
        // sign-in is still locked by the open claim, so the claim stays decidable: otherwise nothing could unlock it.
        JsonNode created = createDependantWithSignIn("Kuda", "kuda.moyo@example.com");
        int accessId = created.path("accessId").asInt();
        String dependant = created.path("patientSystemId").asText();
        jdbc.update("UPDATE dependent_access SET is_active = FALSE, revoked_at = now() WHERE access_id = ?", accessId);

        assertEquals("ACCOUNT_PENDING_VERIFICATION", json(login("kuda.moyo@example.com")).path("code").asText());
        assertEquals(1, json(doGet(CLAIMS + "?status=PENDING_VERIFICATION", admin)).path("totalElements").asInt(),
                "an ended claim is still waiting for a decision");
        JsonNode claim = json(doGet(CLAIMS + "/" + accessId, admin));
        assertEquals("PENDING_VERIFICATION", claim.path("status").asText());
        assertFalse(claim.path("grantActive").asBoolean());
        assertEquals("kuda.moyo@example.com", claim.path("patientEmail").asText());

        // The address on file was typed by the caregiver: verifying needs the dependant's own, confirmed by the admin
        MvcResult noEmail = doPost(CLAIMS + "/" + accessId + "/verify", admin, null);
        assertEquals(400, status(noEmail), noEmail.getResponse().getContentAsString());
        assertEquals("DEPENDANT_EMAIL_REQUIRED", json(noEmail).path("code").asText());
        assertEquals("PENDING_VERIFICATION", jdbc.queryForObject(
                "SELECT guardian_verification_status FROM dependent_access WHERE access_id = ?", String.class, accessId),
                "nothing changed");
        assertEquals(409, status(doPost(CLAIMS + "/" + accessId + "/verify", admin,
                Map.of("dependantEmail", caregiver.getEmail()))), "another account's address");
        // The address follows the rules of account emails, and a bad one is named, not a vague conflict
        for (String bad : List.of("kuda.own@example", "kuda own@example.com", "k".repeat(140) + "@example.com")) {
            MvcResult invalid = doPost(CLAIMS + "/" + accessId + "/verify", admin, Map.of("dependantEmail", bad));
            assertEquals(400, status(invalid), bad);
            JsonNode body = json(invalid);
            assertEquals("VALIDATION_FAILED", body.path("code").asText(), bad);
            assertEquals(1, body.path("errors").size(), body.toString());
            assertEquals("dependantEmail", body.path("errors").get(0).path("field").asText(), bad);
        }
        assertEquals("PENDING_VERIFICATION", jdbc.queryForObject(
                "SELECT guardian_verification_status FROM dependent_access WHERE access_id = ?", String.class, accessId));

        assertEquals(200, status(doPost(CLAIMS + "/" + accessId + "/verify", admin,
                Map.of("dependantEmail", "Kuda.Own@Example.com"))));
        // The password the caregiver chose no longer works: the dependant sets their own from the emailed link
        assertNotEquals(200, status(login("kuda.moyo@example.com")), "the caregiver-chosen password is cleared");
        assertNull(jdbc.queryForObject("SELECT password_hash FROM users WHERE system_id = ?", String.class, dependant));
        assertEquals("kuda.own@example.com",
                jdbc.queryForObject("SELECT email FROM users WHERE system_id = ?", String.class, dependant));
        List<PasswordTestSupport.StoredEmail> links = PasswordTestSupport.emails(jdbc,
                AdminPasswordResetRequestedEvent.TEMPLATE_GUARDIAN_VERIFIED);
        assertEquals(1, links.size(), links.toString());
        assertEquals("kuda.own@example.com", links.get(0).to(), "only the confirmed address gets the link");
        assertFalse(links.get(0).body().contains("person who invited you"), "never sends them back to the caregiver");
        assertEquals(0, PasswordTestSupport.count(jdbc, "SELECT COUNT(*) FROM outbound_messages WHERE recipient_address = ?",
                "kuda.moyo@example.com"), "nothing goes to the caregiver-typed address");
        assertEquals(Boolean.FALSE, jdbc.queryForObject(
                "SELECT is_active FROM dependent_access WHERE access_id = ?", Boolean.class, accessId), "still revoked");
        assertEquals(403, status(doGet(records(dependant), caregiver)));
        assertEquals(0, json(doGet(CLAIMS + "?status=PENDING_VERIFICATION", admin)).path("totalElements").asInt());

        // The link expired: support re-sends it with the admin password reset, in wording that never points back to
        // the caregiver (not the caregiver invitation's template)
        assertEquals(200, status(doPost("/api/admin/users/" + dependant + "/password-reset", admin, null)));
        List<PasswordTestSupport.StoredEmail> resent = PasswordTestSupport.emails(jdbc,
                AdminPasswordResetRequestedEvent.TEMPLATE_SUPPORT_INVITE);
        assertEquals(1, resent.size(), resent.toString());
        assertEquals("kuda.own@example.com", resent.get(0).to());
        assertTrue(resent.get(0).body().contains("contact CareNexus support for a new link"), resent.get(0).body());
        assertFalse(resent.get(0).body().contains("person who invited you"), "never sends them back to the caregiver");
        assertEquals(0, PasswordTestSupport.count(jdbc,
                "SELECT COUNT(*) FROM outbound_messages WHERE template_id = 'account-password-invite'"));
    }

    @Test
    void anEndedClaimOfAManagedDependant_needsNoEmail_andSendsNothing() throws Exception {
        JsonNode created = createDependant("Tino");
        int accessId = created.path("accessId").asInt();
        jdbc.update("UPDATE dependent_access SET is_active = FALSE, revoked_at = now() WHERE access_id = ?", accessId);

        assertEquals(200, status(doPost(CLAIMS + "/" + accessId + "/verify", admin, null)));
        assertTrue(PasswordTestSupport.emails(jdbc, AdminPasswordResetRequestedEvent.TEMPLATE_GUARDIAN_VERIFIED).isEmpty());
    }

    @Test
    void anExpiredClaim_showsTheGrantAsEnded_andCanBeVerifiedOrRejected() throws Exception {
        JsonNode verifiedLater = createDependantWithSignIn("Rufaro", "rufaro.moyo@example.com");
        int verifiedId = verifiedLater.path("accessId").asInt();
        JsonNode rejectedLater = createDependantWithSignIn("Chipo", "chipo.moyo@example.com");
        int rejectedId = rejectedLater.path("accessId").asInt();
        jdbc.update("UPDATE dependent_access SET expires_at = now() - interval '1 day' WHERE access_id IN (?, ?)",
                verifiedId, rejectedId);

        assertEquals(2, json(doGet(CLAIMS + "?status=PENDING_VERIFICATION", admin)).path("totalElements").asInt());
        assertFalse(json(doGet(CLAIMS + "/" + verifiedId, admin)).path("grantActive").asBoolean(), "expired = ended");

        assertEquals(200, status(doPost(CLAIMS + "/" + verifiedId + "/verify", admin,
                Map.of("dependantEmail", "rufaro.own@example.com"))));
        assertNull(jdbc.queryForObject("SELECT password_hash FROM users WHERE system_id = ?", String.class,
                verifiedLater.path("patientSystemId").asText()), "an expired grant counts as ended");
        assertEquals(403, status(doGet(records(verifiedLater.path("patientSystemId").asText()), caregiver)));

        assertEquals(200, status(doPost(CLAIMS + "/" + rejectedId + "/reject", admin, Map.of("reason", "No proof"))));
        assertEquals("ACCOUNT_REJECTED", json(login("chipo.moyo@example.com")).path("code").asText());
    }

    @Test
    void decisions_lockTheRow_andStaleWritesFail() throws Exception {
        JsonNode created = createDependant("Tatenda");
        int accessId = created.path("accessId").asInt();
        Long before = jdbc.queryForObject("SELECT version FROM dependent_access WHERE access_id = ?", Long.class, accessId);
        assertEquals(200, status(doPost(CLAIMS + "/" + accessId + "/reject", admin, Map.of("reason", "No proof"))));
        Long after = jdbc.queryForObject("SELECT version FROM dependent_access WHERE access_id = ?", Long.class, accessId);
        assertTrue(after > before, "a decision bumps the row version");
        // The opposite decision reads the committed row under the lock and is refused (no stale overwrite)
        assertEquals(409, status(doPost(CLAIMS + "/" + accessId + "/verify", admin, null)));
        assertEquals("REJECTED", jdbc.queryForObject(
                "SELECT guardian_verification_status FROM dependent_access WHERE access_id = ?", String.class, accessId));
    }
}
