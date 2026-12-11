package com.carenexus.api.delivery.push;

import com.carenexus.api.delivery.DeliveryException;
import com.carenexus.api.delivery.SendResult;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import tools.jackson.databind.JsonNode;

import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/** Sends a generic device alert through Expo. The in-app inbox holds the notification content. */
@Slf4j
public class ExpoPushSender implements PushSender {

    public static final String PROVIDER = "expo";
    private static final URI SEND_URL = URI.create("https://exp.host/--/api/v2/push/send");
    private static final URI RECEIPT_URL = URI.create("https://exp.host/--/api/v2/push/getReceipts");
    private static final Pattern TICKET_ID = Pattern.compile("[A-Za-z0-9_-]{1,200}");
    private static final Pattern EXPO_TOKEN = Pattern.compile("(?:Exponent|Expo)PushToken\\[[A-Za-z0-9_-]{1,490}]");
    private final RestClient client;
    private final String accessToken;
    private final ExpoPushReceipts receipts;

    public ExpoPushSender(String accessToken, ExpoPushReceipts receipts) {
        this(defaultClient(), accessToken, receipts);
    }

    ExpoPushSender(RestClient client, String accessToken, ExpoPushReceipts receipts) {
        if (accessToken == null || accessToken.isBlank() || accessToken.chars().anyMatch(Character::isWhitespace)) {
            throw new IllegalStateException("DELIVERY_EXPO_ACCESS_TOKEN is required for Expo push delivery.");
        }
        this.client = client;
        this.accessToken = accessToken;
        this.receipts = receipts;
    }

    private static RestClient defaultClient() {
        HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(Duration.ofSeconds(10));
        return RestClient.builder().requestFactory(factory).build();
    }

    @Override
    public String providerName() {
        return PROVIDER;
    }

    @Override
    public boolean isConfigured() {
        return true;
    }

    @Override
    public SendResult send(PushMessage message) {
        List<PushTarget> targets = message.targets().stream()
                .filter(target -> "IOS".equals(target.platform()) || "ANDROID".equals(target.platform()))
                .filter(target -> target.token() != null && EXPO_TOKEN.matcher(target.token()).matches())
                .filter(target -> target.deviceId() != null && target.generation() != null)
                .distinct()
                .toList();
        if (targets.isEmpty()) {
            throw new DeliveryException("No Expo push devices", false);
        }

        List<Map<String, String>> alerts = targets.stream().map(target -> Map.of(
                "to", target.token(),
                "title", "CareNexus",
                "body", "You have a new update. Open CareNexus to view it.",
                "channelId", "updates"
        )).toList();
        return acceptTickets(post(SEND_URL, alerts), targets);
    }

    private JsonNode post(URI url, Object body) {
        try {
            return client.post().uri(url)
                    .headers(headers -> headers.setBearerAuth(accessToken))
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(body)
                    .retrieve()
                    .body(JsonNode.class);
        } catch (RestClientResponseException e) {
            int status = e.getStatusCode().value();
            throw new DeliveryException("Expo HTTP " + status, status == 429 || status >= 500);
        } catch (RestClientException e) {
            throw new DeliveryException("Could not reach Expo", true);
        }
    }

    private SendResult acceptTickets(JsonNode response, List<PushTarget> targets) {
        JsonNode tickets = response == null ? null : response.path("data");
        if (tickets == null || !tickets.isArray() || tickets.size() != targets.size()) {
            throw new DeliveryException("Unexpected Expo ticket response", true);
        }

        String firstId = null;
        int rejected = 0;
        boolean retryable = false;
        for (int i = 0; i < targets.size(); i++) {
            PushTarget target = targets.get(i);
            JsonNode ticket = tickets.get(i);
            String status = ticket.path("status").asText("");
            String id = ticket.path("id").asText("");
            if ("ok".equals(status) && TICKET_ID.matcher(id).matches()) {
                receipts.track(id, target);
                if (firstId == null) firstId = id;
                continue;
            }
            rejected++;
            String error = ticket.path("details").path("error").asText("");
            if ("DeviceNotRegistered".equals(error)) {
                receipts.retireRegistration(target.deviceId(), target.generation());
            }
            if ("MessageRateExceeded".equals(error) || !"error".equals(status)) retryable = true;
        }
        if (firstId == null) throw new DeliveryException("Expo rejected all device tickets", retryable);
        // The outbox retries a whole notification. Replaying partial successes would notify accepted devices again.
        if (rejected > 0) log.warn("Expo accepted a partial device batch; rejected tickets={}", rejected);
        return new SendResult(firstId);
    }

    enum ReceiptStatus { ACCEPTED, STALE_DEVICE, CONFIGURATION_ERROR, REJECTED }

    Map<String, ReceiptStatus> fetchReceipts(List<String> ids) {
        JsonNode response = post(RECEIPT_URL, Map.of("ids", ids));
        JsonNode receiptsById = response == null ? null : response.path("data");
        if (receiptsById == null || !receiptsById.isObject()) {
            throw new DeliveryException("Unexpected Expo receipt response", true);
        }
        Map<String, ReceiptStatus> results = new HashMap<>();
        for (String id : ids) {
            JsonNode receipt = receiptsById.path(id);
            String status = receipt.path("status").asText("");
            if ("ok".equals(status)) {
                results.put(id, ReceiptStatus.ACCEPTED);
            } else if ("error".equals(status)) {
                String error = receipt.path("details").path("error").asText("");
                results.put(id, switch (error) {
                    case "DeviceNotRegistered" -> ReceiptStatus.STALE_DEVICE;
                    case "InvalidCredentials", "MismatchSenderId" -> ReceiptStatus.CONFIGURATION_ERROR;
                    default -> ReceiptStatus.REJECTED;
                });
            }
        }
        return results;
    }
}
