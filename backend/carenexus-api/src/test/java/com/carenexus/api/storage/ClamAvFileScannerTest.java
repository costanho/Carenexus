package com.carenexus.api.storage;

import com.carenexus.api.storage.config.StorageProperties.ClamAv;
import com.carenexus.api.storage.provider.ClamAvFileScanner;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Arrays;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

class ClamAvFileScannerTest {

    @Test
    void sendsEveryChunkAndUsesFileSignaturesInsteadOfTheDeclaredType() throws Exception {
        byte[] file = Arrays.copyOf("%PDF-1.7".getBytes(StandardCharsets.US_ASCII), 34_000);
        file[file.length - 1] = 12;
        try (ServerSocket relay = relay()) {
            FutureTask<byte[]> captured = respond(relay, "stream: OK\0");
            ScanResult result = scanner(relay).scan(new ByteArrayInputStream(file), "image/jpeg", "test.jpg");

            assertTrue(result.clean());
            assertEquals(ScanResult.PDF, result.detectedContentType());
            assertArrayEquals(file, captured.get(5, TimeUnit.SECONDS));
        }
    }

    @Test
    void rejectsFoundMalwareWithoutCopyingTheProviderResponse() throws Exception {
        try (ServerSocket relay = relay()) {
            FutureTask<byte[]> captured = respond(relay, "stream: Test-Malware-Signature FOUND\0");
            ScanResult result = scanner(relay).scan(new ByteArrayInputStream(new byte[] {1, 2, 3}), null, null);

            assertFalse(result.clean());
            assertEquals("Malware signature found", result.reason());
            assertArrayEquals(new byte[] {1, 2, 3}, captured.get(5, TimeUnit.SECONDS));
        }
    }

    @Test
    void aStreamLimitOrMalformedReplyFailsClosed() throws Exception {
        for (String response : new String[] {"INSTREAM size limit exceeded. ERROR\0", "stream: OK"}) {
            try (ServerSocket relay = relay()) {
                FutureTask<byte[]> captured = respond(relay, response);
                assertThrows(StorageException.class,
                        () -> scanner(relay).scan(new ByteArrayInputStream(new byte[] {1}), null, null));
                assertArrayEquals(new byte[] {1}, captured.get(5, TimeUnit.SECONDS));
            }
        }
    }

    @Test
    void aScannerThatNeverRespondsDoesNotHoldTheUploadOpen() throws Exception {
        try (ServerSocket relay = relay()) {
            FutureTask<Void> accepted = new FutureTask<>(() -> {
                try (Socket client = relay.accept()) {
                    client.getInputStream().transferTo(java.io.OutputStream.nullOutputStream());
                    return null;
                }
            });
            start(accepted);
            ClamAv settings = settings(relay);
            settings.setTimeoutMs(200);

            assertTimeoutPreemptively(Duration.ofSeconds(3), () -> assertThrows(StorageException.class,
                    () -> new ClamAvFileScanner(settings).scan(new ByteArrayInputStream(new byte[] {1}), null, null)));
            accepted.get(3, TimeUnit.SECONDS);
        }
    }

    @Test
    void offHostScanningDoesNotAllowPlaintextTransport() {
        ClamAv config = new ClamAv();
        config.setHost("scanner.example.test");
        assertThrows(IllegalStateException.class, () -> new ClamAvFileScanner(config));
        config.setTls(true);
        assertEquals("clamav", new ClamAvFileScanner(config).providerName());
    }

    private static ServerSocket relay() throws Exception {
        return new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"));
    }

    private static ClamAv settings(ServerSocket relay) {
        ClamAv settings = new ClamAv();
        settings.setPort(relay.getLocalPort());
        return settings;
    }

    private static FileScanner scanner(ServerSocket relay) {
        return new ClamAvFileScanner(settings(relay));
    }

    private static FutureTask<byte[]> respond(ServerSocket relay, String verdict) {
        FutureTask<byte[]> task = new FutureTask<>(() -> {
            try (Socket client = relay.accept();
                 DataInputStream in = new DataInputStream(client.getInputStream())) {
                client.setSoTimeout(5_000);
                assertEquals("zINSTREAM\0", new String(in.readNBytes(10), StandardCharsets.US_ASCII));
                ByteArrayOutputStream file = new ByteArrayOutputStream();
                for (int size; (size = in.readInt()) > 0; ) {
                    file.write(in.readNBytes(size));
                }
                client.getOutputStream().write(verdict.getBytes(StandardCharsets.US_ASCII));
                client.getOutputStream().flush();
                return file.toByteArray();
            }
        });
        start(task);
        return task;
    }

    private static void start(FutureTask<?> task) {
        Thread thread = new Thread(task, "loopback-clamav-test");
        thread.setDaemon(true);
        thread.start();
    }
}
