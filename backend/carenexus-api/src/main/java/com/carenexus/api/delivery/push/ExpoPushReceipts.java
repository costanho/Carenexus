package com.carenexus.api.delivery.push;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

/** Short-lived receipt work. The send and receipt workers supply the surrounding transactions. */
@Repository
@RequiredArgsConstructor
public class ExpoPushReceipts {

    private static final int BATCH_SIZE = 500;
    private static final int EXPIRY_BATCH_SIZE = 1_000;
    private final JdbcTemplate jdbc;
    private final Clock clock;

    record Pending(String ticketId, int deviceId, UUID generation, int attempts, Instant expiresAt) {}

    void track(String ticketId, PushTarget target) {
        Instant now = clock.instant();
        jdbc.update("""
                INSERT INTO expo_push_receipts (
                    ticket_id, device_id, registration_generation, next_attempt_at, expires_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (ticket_id) DO NOTHING
                """, ticketId, target.deviceId(), target.generation(), stamp(now.plus(Duration.ofMinutes(15))),
                stamp(now.plus(Duration.ofHours(24))));
    }

    List<Pending> lockDue(Instant now) {
        OffsetDateTime cutoff = stamp(now);
        return jdbc.query("""
                SELECT ticket_id, device_id, registration_generation, attempts, expires_at
                FROM expo_push_receipts
                WHERE next_attempt_at <= ? AND expires_at > ?
                ORDER BY next_attempt_at, ticket_id
                LIMIT ? FOR UPDATE SKIP LOCKED
                """, (row, index) -> new Pending(row.getString("ticket_id"), row.getInt("device_id"),
                row.getObject("registration_generation", UUID.class), row.getInt("attempts"),
                row.getObject("expires_at", OffsetDateTime.class).toInstant()), cutoff, cutoff, BATCH_SIZE);
    }

    int expire(Instant now) {
        return jdbc.update("""
                DELETE FROM expo_push_receipts
                WHERE ticket_id IN (
                    SELECT ticket_id FROM expo_push_receipts WHERE expires_at <= ?
                    ORDER BY expires_at, ticket_id LIMIT ? FOR UPDATE SKIP LOCKED
                )
                """, stamp(now), EXPIRY_BATCH_SIZE);
    }

    void defer(Pending receipt, Instant next) {
        jdbc.update("""
                UPDATE expo_push_receipts SET attempts = attempts + 1, next_attempt_at = ? WHERE ticket_id = ?
                """, stamp(next), receipt.ticketId());
    }

    void complete(String id) {
        jdbc.update("DELETE FROM expo_push_receipts WHERE ticket_id = ?", id);
    }

    void retireRegistration(int deviceId, UUID generation) {
        jdbc.update("DELETE FROM push_devices WHERE device_id = ? AND registration_generation = ?", deviceId, generation);
    }

    private static OffsetDateTime stamp(Instant instant) {
        return OffsetDateTime.ofInstant(instant, ZoneOffset.UTC);
    }
}
