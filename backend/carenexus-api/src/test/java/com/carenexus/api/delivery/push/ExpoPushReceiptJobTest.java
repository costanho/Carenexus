package com.carenexus.api.delivery.push;

import com.carenexus.api.common.job.JobSupport;
import com.carenexus.api.delivery.DeliveryException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.mockito.Mockito.*;

class ExpoPushReceiptJobTest {

    private static final Instant NOW = Instant.parse("2026-11-20T13:00:00Z");
    private static final UUID GENERATION = UUID.fromString("c89c207e-e254-442e-9af1-fdf797415040");

    private final ExpoPushReceipts store = mock(ExpoPushReceipts.class);
    private final ExpoPushSender sender = mock(ExpoPushSender.class);
    private final JobSupport jobs = mock(JobSupport.class);
    private final ExpoPushReceiptJob job =
            new ExpoPushReceiptJob(jobs, sender, store, Clock.fixed(NOW, ZoneOffset.UTC));

    @BeforeEach
    void enableJob() {
        when(jobs.enabled()).thenReturn(true);
    }

    @Test
    void retiresOnlyExactRegistrationAndReschedulesMissingReceipts() {
        var stale = pending("stale", 1, 0);
        var missing = pending("missing", 2, 1);
        var delivered = pending("ok", 3, 0);
        when(store.lockDue(NOW)).thenReturn(List.of(stale, missing, delivered));
        when(sender.fetchReceipts(List.of("stale", "missing", "ok"))).thenReturn(Map.of(
                "stale", ExpoPushSender.ReceiptStatus.STALE_DEVICE,
                "ok", ExpoPushSender.ReceiptStatus.ACCEPTED));

        job.sweepOnce();

        verify(store).expire(NOW);
        verify(store).lockDue(NOW);
        verify(store).retireRegistration(1, GENERATION);
        verify(store).complete("stale");
        verify(store).complete("ok");
        verify(store).defer(missing, NOW.plusSeconds(600));
        verifyNoMoreInteractions(store);
    }

    @Test
    void anUnavailableProviderDefersUntilTheBoundedExpiry() {
        var expiresSoon = new ExpoPushReceipts.Pending("soon", 1, GENERATION, 4, NOW.plusSeconds(60));
        when(store.lockDue(NOW)).thenReturn(List.of(expiresSoon));
        when(sender.fetchReceipts(List.of("soon"))).thenThrow(new DeliveryException("Expo HTTP 503", true));

        job.sweepOnce();

        verify(store).expire(NOW);
        verify(store).lockDue(NOW);
        verify(store).defer(expiresSoon, expiresSoon.expiresAt());
        verifyNoMoreInteractions(store);
    }

    private static ExpoPushReceipts.Pending pending(String id, int deviceId, int attempts) {
        return new ExpoPushReceipts.Pending(id, deviceId, GENERATION, attempts, NOW.plusSeconds(3600));
    }
}
