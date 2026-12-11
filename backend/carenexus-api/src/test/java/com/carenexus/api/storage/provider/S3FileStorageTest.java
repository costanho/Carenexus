package com.carenexus.api.storage.provider;

import com.carenexus.api.storage.StorageException;
import com.carenexus.api.storage.StoredFile;
import com.carenexus.api.storage.StoredFileNotFoundException;
import com.carenexus.api.storage.config.StorageProperties.S3;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

class S3FileStorageTest {

    private static final String BUCKET = "test-bucket";
    private static final String KEY = "documents/2026/11/fixture";
    private static final String SHA_256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    @TempDir
    Path spoolDir;

    private HttpServer endpoint;
    private final ConcurrentHashMap<String, byte[]> objects = new ConcurrentHashMap<>();
    private final AtomicReference<StoredHeaders> lastPut = new AtomicReference<>();

    @BeforeEach
    void startEndpoint() throws IOException {
        endpoint = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        endpoint.createContext("/" + BUCKET + "/", this::handle);
        endpoint.start();
    }

    @AfterEach
    void stopEndpoint() {
        endpoint.stop(0);
    }

    @Test
    void storesChecksummedEncryptedContentAndStreamsItThroughTheApi() throws Exception {
        try (S3FileStorage storage = storage(null)) {
            StoredFile stored = storage.put(KEY, "application/pdf", content("abc"), 3);
            assertEquals(new StoredFile(KEY, 3, SHA_256), stored);

            StoredHeaders headers = lastPut.get();
            assertTrue(headers.authorization().startsWith("AWS4-HMAC-SHA256 "));
            assertEquals("AES256", headers.encryption());
            assertEquals("ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=", headers.checksum());
            assertEquals("application/pdf", headers.contentType());
            assertNull(headers.acl());
            assertNull(headers.contentEncoding(), "Replayable uploads use a plain request body for S3 compatibility");
            try (InputStream result = storage.open(KEY)) {
                assertArrayEquals("abc".getBytes(StandardCharsets.UTF_8), result.readAllBytes());
            }
            assertTrue(storage.signedUrl(KEY, Duration.ofMinutes(1)).isEmpty());

            storage.delete(KEY);
            storage.delete(KEY);
            assertThrows(StoredFileNotFoundException.class, () -> storage.open(KEY));
            assertSpoolIsEmpty();
        }
    }

    @Test
    void supportsKmsAndRejectsIncorrectLengthsBeforeReplacingStoredObjects() throws Exception {
        try (S3FileStorage storage = storage("test-kms-alias")) {
            assertEquals(SHA_256, storage.put(KEY, "application/pdf", content("abc"), -1).sha256());
            StoredHeaders headers = lastPut.get();
            assertEquals("aws:kms", headers.encryption());
            assertEquals("test-kms-alias", headers.kmsKey());

            assertThrows(StorageException.class, () -> storage.put(KEY, "application/pdf", content("abcd"), 3));
            assertThrows(StorageException.class, () -> storage.put(KEY, "application/pdf", content("ab"), 3));
            assertThrows(StorageException.class, () -> storage.open("../" + KEY));
            assertSame(headers, lastPut.get());
            assertArrayEquals("abc".getBytes(StandardCharsets.UTF_8), objects.get(KEY));
            assertSpoolIsEmpty();
        }
    }

    private S3FileStorage storage(String kmsKey) {
        S3 settings = new S3();
        settings.setBucket(BUCKET);
        settings.setRegion("us-east-1");
        settings.setPathStyle(true);
        settings.setSpoolDir(spoolDir.toString());
        settings.setKmsKeyId(kmsKey);
        return new S3FileStorage(settings, S3FileStorage.clientBuilder(settings)
                .endpointOverride(URI.create("http://127.0.0.1:" + endpoint.getAddress().getPort()))
                .credentialsProvider(StaticCredentialsProvider.create(
                        AwsBasicCredentials.create("fixture-access", "fixture-secret"))));
    }

    private static ByteArrayInputStream content(String value) {
        return new ByteArrayInputStream(value.getBytes(StandardCharsets.UTF_8));
    }

    private void assertSpoolIsEmpty() throws IOException {
        try (var files = Files.list(spoolDir)) {
            assertEquals(0, files.count());
        }
    }

    private void handle(HttpExchange exchange) throws IOException {
        String key = exchange.getRequestURI().getPath().substring(BUCKET.length() + 2);
        try {
            switch (exchange.getRequestMethod()) {
                case "PUT" -> {
                    var requestHeaders = exchange.getRequestHeaders();
                    var headers = new StoredHeaders(requestHeaders.getFirst("Authorization"),
                            requestHeaders.getFirst("X-Amz-Server-Side-Encryption"),
                            requestHeaders.getFirst("X-Amz-Server-Side-Encryption-Aws-Kms-Key-Id"),
                            requestHeaders.getFirst("X-Amz-Checksum-Sha256"), requestHeaders.getFirst("Content-Type"),
                            requestHeaders.getFirst("X-Amz-Acl"), requestHeaders.getFirst("Content-Encoding"));
                    byte[] body = exchange.getRequestBody().readAllBytes();
                    objects.put(key, body);
                    lastPut.set(headers);
                    exchange.sendResponseHeaders(200, -1);
                }
                case "GET" -> {
                    byte[] body = objects.get(key);
                    if (body == null) {
                        exchange.sendResponseHeaders(404, -1);
                    } else {
                        exchange.getResponseHeaders().set("Content-Type", "application/pdf");
                        exchange.sendResponseHeaders(200, body.length);
                        exchange.getResponseBody().write(body);
                    }
                }
                case "DELETE" -> {
                    objects.remove(key);
                    exchange.sendResponseHeaders(204, -1);
                }
                default -> exchange.sendResponseHeaders(405, -1);
            }
        } finally {
            exchange.close();
        }
    }

    private record StoredHeaders(String authorization, String encryption, String kmsKey,
                                 String checksum, String contentType, String acl, String contentEncoding) {
    }
}
