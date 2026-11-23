package com.carenexus.api.delivery.push;

import com.carenexus.api.delivery.DeliveryException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

class ExpoPushSenderTest {

    private static final String TOKEN = "ExponentPushToken[synthetic_token]";
    private static final String OTHER_TOKEN = "ExpoPushToken[other_test_token]";
    private static final String ACCOUNT = "SYNTHETIC-ACCOUNT";
    private static final UUID GENERATION = UUID.fromString("c89c207e-e254-442e-9af1-fdf797415040");
    private static final PushTarget IOS = new PushTarget("IOS", TOKEN, 1, GENERATION);
    private static final PushTarget ANDROID = new PushTarget("ANDROID", OTHER_TOKEN, 2, GENERATION);
    private final ExpoPushReceipts receipts = mock(ExpoPushReceipts.class);
    private MockRestServiceServer expo;
    private ExpoPushSender sender;

    @BeforeEach
    void setUp() {
        RestClient.Builder client = RestClient.builder();
        expo = MockRestServiceServer.bindTo(client).build();
        sender = new ExpoPushSender(client.build(), "synthetic-access-token", receipts);
    }

    @Test
    void sendsGenericContentAndIgnoresWebTargets() {
        expo.expect(requestTo("https://exp.host/--/api/v2/push/send"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(header(HttpHeaders.AUTHORIZATION, "Bearer synthetic-access-token"))
                .andExpect(content().json("""
                        [{"to":"ExponentPushToken[synthetic_token]","title":"CareNexus",
                          "body":"You have a new update. Open CareNexus to view it.","channelId":"updates"}]
                        """, org.springframework.test.json.JsonCompareMode.STRICT))
                .andRespond(withSuccess("""
                        {"data":[{"status":"ok","id":"synthetic-ticket"}]}
                        """, MediaType.APPLICATION_JSON));

        assertEquals("synthetic-ticket", sender.send(message(IOS,
                new PushTarget("WEB", OTHER_TOKEN))).providerMessageId());
        verify(receipts).track("synthetic-ticket", IOS);
        expo.verify();
    }

    @Test
    void removesStaleTokenOfTheDispatchAccountWithoutRetryingAcceptedDevices() {
        expo.expect(anything()).andRespond(withSuccess("""
                {"data":[{"status":"error","details":{"error":"DeviceNotRegistered"}},
                         {"status":"ok","id":"accepted-ticket"}]}
                """, MediaType.APPLICATION_JSON));

        assertEquals("accepted-ticket", sender.send(message(IOS,
                ANDROID)).providerMessageId());
        verify(receipts).retireRegistration(1, GENERATION);
        verify(receipts).track("accepted-ticket", ANDROID);
    }

    @Test
    void retriesThrottlingWithSanitizedError() {
        expo.expect(anything()).andRespond(withStatus(HttpStatus.TOO_MANY_REQUESTS)
                .body("Rejected " + TOKEN));

        DeliveryException error = assertThrows(DeliveryException.class,
                () -> sender.send(message(IOS)));
        assertTrue(error.isRetryable());
        assertFalse(error.getMessage().contains(TOKEN));
    }

    @Test
    void requiresCredentialsAndSkipsMalformedTargets() {
        assertThrows(IllegalStateException.class, () -> new ExpoPushSender(RestClient.create(), " ", receipts));
        DeliveryException error = assertThrows(DeliveryException.class,
                () -> sender.send(message(new PushTarget("ANDROID", "invalid-token"))));
        assertFalse(error.isRetryable());
        expo.verify();
    }

    @Test
    void readsBatchReceiptsWithoutRequestingUndispatchedIds() {
        expo.expect(requestTo("https://exp.host/--/api/v2/push/getReceipts"))
                .andExpect(header(HttpHeaders.AUTHORIZATION, "Bearer synthetic-access-token"))
                .andExpect(content().json("""
                        {"ids":["ok","stale","missing","config"]}
                        """, org.springframework.test.json.JsonCompareMode.STRICT))
                .andRespond(withSuccess("""
                        {"data":{"ok":{"status":"ok"},
                          "stale":{"status":"error","details":{"error":"DeviceNotRegistered"}},
                          "config":{"status":"error","details":{"error":"InvalidCredentials"}},
                          "older":{"status":"ok"}}}
                        """, MediaType.APPLICATION_JSON));
        assertEquals(Map.of("ok", ExpoPushSender.ReceiptStatus.ACCEPTED,
                        "stale", ExpoPushSender.ReceiptStatus.STALE_DEVICE,
                        "config", ExpoPushSender.ReceiptStatus.CONFIGURATION_ERROR),
                sender.fetchReceipts(List.of("ok", "stale", "missing", "config")));
        expo.verify();
    }

    private static PushMessage message(PushTarget... targets) {
        return new PushMessage(ACCOUNT, List.of(targets), "Synthetic lab result", "Synthetic patient name",
                Map.of("actionUrl", "/dashboard/patient?name=synthetic"), "message-1");
    }
}
