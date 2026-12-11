package com.carenexus.api.delivery.repository;

import com.carenexus.api.delivery.model.OutboundMessage;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

@Repository
public interface OutboundMessageRepository extends JpaRepository<OutboundMessage, Integer>,
        JpaSpecificationExecutor<OutboundMessage> {

    /** Ids of due rows, oldest due first. Not locked: each row is claimed on its own with {@link #lockDue}. */
    @Query(value = "SELECT message_id FROM outbound_messages WHERE status = 'PENDING' AND next_attempt_at <= :now "
            + "ORDER BY next_attempt_at, message_id LIMIT :limit", nativeQuery = true)
    List<Integer> findDueIds(@Param("now") Instant now, @Param("limit") int limit);

    /**
     * Claims one due row for the current transaction. Empty when the row is no longer due (another worker sent it)
     * or another transaction holds it (FOR UPDATE SKIP LOCKED). Call inside a transaction.
     */
    @Query(value = "SELECT * FROM outbound_messages WHERE message_id = :id AND status = 'PENDING' "
            + "AND next_attempt_at <= :now FOR UPDATE SKIP LOCKED", nativeQuery = true)
    Optional<OutboundMessage> lockDue(@Param("id") Integer id, @Param("now") Instant now);

    /** Current account, channel and destination for a claimed in-app notification. Does not retarget queued mail. */
    @Query(value = """
            SELECT EXISTS (
                SELECT 1
                  FROM outbound_messages m
                  JOIN notifications n ON n.notification_id = m.notification_id AND n.system_id = m.recipient_system_id
                  JOIN users u ON u.system_id = m.recipient_system_id
             LEFT JOIN user_settings s ON s.system_id = u.system_id
                 WHERE m.message_id = :id
                   AND u.is_active = TRUE AND u.closed_at IS NULL
                   AND (n.expires_at IS NULL OR n.expires_at > :now)
                   AND CASE m.channel
                       WHEN 'EMAIL' THEN COALESCE(s.email_notifications, TRUE) AND TRIM(u.email) = m.recipient_address
                       WHEN 'SMS' THEN COALESCE(s.sms_notifications, TRUE) AND TRIM(u.phone) = m.recipient_address
                       WHEN 'PUSH' THEN COALESCE(s.push_notifications, TRUE)
                       ELSE FALSE
                   END
            )
            """, nativeQuery = true)
    boolean notificationDeliveryAllowed(@Param("id") Integer id, @Param("now") LocalDateTime now);

    Optional<OutboundMessage> findByDedupeKey(String dedupeKey);
}
