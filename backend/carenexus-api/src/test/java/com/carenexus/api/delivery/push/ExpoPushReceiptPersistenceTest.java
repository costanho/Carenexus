package com.carenexus.api.delivery.push;

import com.carenexus.api.releasegates.CommittedIntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class ExpoPushReceiptPersistenceTest extends CommittedIntegrationTest {

    private static final String DEVICES = "/api/notifications/devices";
    private static final String TOKEN = "ExpoPushToken[synthetic_receipt_device]";

    @Autowired
    private ExpoPushReceipts receipts;

    @Test
    void staleReceiptCannotRetireARefreshedOrReassignedDevice() throws Exception {
        Map<String, String> request = Map.of("platform", "ANDROID", "token", TOKEN);
        assertEquals(201, doPost(DEVICES, patient, request).getResponse().getStatus());
        PushTarget original = target();
        receipts.track("synthetic-old-ticket", original);

        assertEquals(200, doPost(DEVICES, patient, request).getResponse().getStatus());
        PushTarget refreshed = target();
        assertEquals(original.deviceId(), refreshed.deviceId());
        assertNotEquals(original.generation(), refreshed.generation());
        receipts.retireRegistration(original.deviceId(), original.generation());
        assertEquals(refreshed, target());

        assertEquals(200, doPost(DEVICES, caregiver, request).getResponse().getStatus());
        PushTarget reassigned = target();
        assertEquals(refreshed.deviceId(), reassigned.deviceId());
        assertNotEquals(refreshed.generation(), reassigned.generation());
        receipts.retireRegistration(refreshed.deviceId(), refreshed.generation());
        assertEquals(reassigned, target());

        receipts.retireRegistration(reassigned.deviceId(), reassigned.generation());
        assertNull(target());
        receipts.complete("synthetic-old-ticket");
    }

    @Test
    void receiptWorkBecomesDueAndExpiresWithoutStoringADeviceToken() throws Exception {
        assertEquals(201, doPost(DEVICES, patient, Map.of("platform", "IOS", "token", TOKEN)).getResponse().getStatus());
        PushTarget device = target();
        receipts.track("synthetic-due-ticket", device);
        Instant next = jdbc.queryForObject("""
                SELECT next_attempt_at FROM expo_push_receipts WHERE ticket_id = 'synthetic-due-ticket'
                """, OffsetDateTime.class).toInstant();

        assertTrue(receipts.lockDue(next.minusSeconds(1)).isEmpty());
        List<ExpoPushReceipts.Pending> due = receipts.lockDue(next);
        var receipt = assertSingleReceipt(due);
        assertEquals("synthetic-due-ticket", receipt.ticketId());
        assertEquals(device.deviceId().intValue(), receipt.deviceId());
        assertEquals(device.generation(), receipt.generation());
        assertEquals(Duration.ofHours(24).minusMinutes(15), Duration.between(next, receipt.expiresAt()));

        receipts.defer(receipt, receipt.expiresAt());
        assertTrue(receipts.lockDue(next).isEmpty());
        assertEquals(1, receipts.expire(receipt.expiresAt()));
        assertTrue(receipts.lockDue(receipt.expiresAt()).isEmpty());
        assertEquals(device, target(), "expiry alone never removes a registration");
    }

    private static ExpoPushReceipts.Pending assertSingleReceipt(List<ExpoPushReceipts.Pending> due) {
        assertEquals(1, due.size());
        return due.get(0);
    }

    private PushTarget target() {
        return jdbc.query("""
                SELECT platform, token, device_id, registration_generation FROM push_devices WHERE token = ?
                """, (row, index) -> new PushTarget(row.getString("platform"), row.getString("token"),
                row.getInt("device_id"), row.getObject("registration_generation", UUID.class)), TOKEN)
                .stream().findFirst().orElse(null);
    }
}
