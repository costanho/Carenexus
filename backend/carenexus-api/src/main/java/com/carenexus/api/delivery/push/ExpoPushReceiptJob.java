package com.carenexus.api.delivery.push;

import com.carenexus.api.common.job.JobSupport;
import com.carenexus.api.delivery.DeliveryException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;

@Slf4j
@Component
@RequiredArgsConstructor
public class ExpoPushReceiptJob {

    private final JobSupport jobs;
    private final PushSender pushSender;
    private final ExpoPushReceipts store;
    private final Clock clock;

    @Scheduled(fixedDelayString = "${carenexus.jobs.expo-receipts.interval-ms:60000}",
            initialDelayString = "${carenexus.jobs.expo-receipts.interval-ms:60000}")
    @Transactional(timeout = 20)
    public void sweepOnce() {
        if (!jobs.enabled()) return;
        Instant now = clock.instant();
        int expired = store.expire(now);
        if (expired > 0) log.warn("Expo receipt work expired; count={}", expired);
        if (!(pushSender instanceof ExpoPushSender expo)) return;

        List<ExpoPushReceipts.Pending> due = store.lockDue(now);
        if (due.isEmpty()) return;
        List<String> ids = due.stream().map(ExpoPushReceipts.Pending::ticketId).toList();
        Map<String, ExpoPushSender.ReceiptStatus> results = fetch(expo, ids);

        int rejected = 0;
        int configurationErrors = 0;
        for (ExpoPushReceipts.Pending receipt : due) {
            ExpoPushSender.ReceiptStatus result = results.get(receipt.ticketId());
            if (result == null) {
                long minutes = Math.min(60, 5L << Math.min(receipt.attempts(), 4));
                Instant later = now.plus(Duration.ofMinutes(minutes));
                store.defer(receipt, later.isBefore(receipt.expiresAt()) ? later : receipt.expiresAt());
                continue;
            }
            switch (result) {
                case STALE_DEVICE -> store.retireRegistration(receipt.deviceId(), receipt.generation());
                case REJECTED -> rejected++;
                case CONFIGURATION_ERROR -> configurationErrors++;
                case ACCEPTED -> { }
            }
            store.complete(receipt.ticketId());
        }
        if (rejected > 0 || configurationErrors > 0) {
            log.warn("Expo push receipt failures; rejected={}, configurationErrors={}", rejected, configurationErrors);
        }
    }

    private Map<String, ExpoPushSender.ReceiptStatus> fetch(ExpoPushSender expo, List<String> ids) {
        try {
            return expo.fetchReceipts(ids);
        } catch (DeliveryException failure) {
            log.warn("Could not check Expo push receipts; count={}, reason={}", ids.size(), failure.getMessage());
            return Map.of();
        }
    }
}
