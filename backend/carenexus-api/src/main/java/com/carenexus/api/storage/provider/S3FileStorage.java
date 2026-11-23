package com.carenexus.api.storage.provider;

import com.carenexus.api.storage.FileStorage;
import com.carenexus.api.storage.StorageException;
import com.carenexus.api.storage.StoredFile;
import com.carenexus.api.storage.StoredFileNotFoundException;
import com.carenexus.api.storage.config.StorageProperties.S3;
import lombok.extern.slf4j.Slf4j;
import software.amazon.awssdk.core.checksums.RequestChecksumCalculation;
import software.amazon.awssdk.core.exception.SdkException;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3ClientBuilder;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.model.S3Exception;
import software.amazon.awssdk.services.s3.model.ServerSideEncryption;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Optional;

/** Private, encrypted objects with downloads streamed through the authorising API. */
@Slf4j
public final class S3FileStorage implements FileStorage, AutoCloseable {

    public static final String PROVIDER = "s3";
    private static final long MAX_PUT_BYTES = 5L * 1024 * 1024 * 1024;

    private final String bucket;
    private final Path spoolDir;
    private final String kmsKeyId;
    private final S3Client client;

    public S3FileStorage(S3 settings) {
        this(settings, clientBuilder(settings));
    }

    S3FileStorage(S3 settings, S3ClientBuilder builder) {
        bucket = required(settings.getBucket(), "bucket");
        spoolDir = Path.of(required(settings.getSpoolDir(), "spool-dir")).toAbsolutePath().normalize();
        if (!Files.isDirectory(spoolDir) || !Files.isWritable(spoolDir)) {
            throw new IllegalStateException("carenexus.storage.s3.spool-dir must be a writable directory");
        }
        kmsKeyId = settings.getKmsKeyId();
        client = builder.build();
    }

    static S3ClientBuilder clientBuilder(S3 settings) {
        S3ClientBuilder builder = S3Client.builder()
                .region(Region.of(required(settings.getRegion(), "region")))
                .forcePathStyle(settings.isPathStyle())
                .serviceConfiguration(config -> config.chunkedEncodingEnabled(false))
                .requestChecksumCalculation(RequestChecksumCalculation.WHEN_REQUIRED)
                .httpClientBuilder(UrlConnectionHttpClient.builder()
                        .connectionTimeout(Duration.ofSeconds(5))
                        .socketTimeout(Duration.ofSeconds(30)))
                .overrideConfiguration(config -> config.apiCallAttemptTimeout(Duration.ofSeconds(35))
                        .apiCallTimeout(Duration.ofSeconds(60)));
        if (settings.getEndpoint() != null && !settings.getEndpoint().isBlank()) {
            builder.endpointOverride(httpsEndpoint(settings.getEndpoint()));
        }
        return builder;
    }

    private static URI httpsEndpoint(String configured) {
        try {
            URI endpoint = URI.create(configured.strip());
            if ("https".equals(endpoint.getScheme()) && endpoint.getHost() != null && endpoint.getRawUserInfo() == null
                    && endpoint.getRawQuery() == null && endpoint.getRawFragment() == null) {
                return endpoint;
            }
        } catch (IllegalArgumentException ignored) {
            // The configuration error must not echo the endpoint or any credentials embedded in it.
        }
        throw new IllegalStateException("carenexus.storage.s3.endpoint must be an HTTPS URL without embedded credentials");
    }

    @Override
    public String providerName() {
        return PROVIDER;
    }

    @Override
    public StoredFile put(String key, String contentType, InputStream content, long size) {
        StorageKeys.validated(key);
        if (content == null || size > MAX_PUT_BYTES) {
            throw new StorageException("Missing or oversized file content");
        }
        Path staged = null;
        try {
            // Validate the complete stream before any remote write. A repeatable file also lets the SDK retry safely.
            staged = Files.createTempFile(spoolDir, "carenexus-s3-", ".tmp");
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long written = stage(content, staged, size, digest);
            byte[] checksum = digest.digest();
            PutObjectRequest.Builder request = PutObjectRequest.builder().bucket(bucket).key(key)
                    .contentType(contentType).checksumSHA256(Base64.getEncoder().encodeToString(checksum));
            if (kmsKeyId == null || kmsKeyId.isBlank()) {
                request.serverSideEncryption(ServerSideEncryption.AES256);
            } else {
                request.serverSideEncryption(ServerSideEncryption.AWS_KMS).ssekmsKeyId(kmsKeyId.strip());
            }
            client.putObject(request.build(), RequestBody.fromFile(staged));
            return new StoredFile(key, written, HexFormat.of().formatHex(checksum));
        } catch (IOException | NoSuchAlgorithmException | SdkException exception) {
            throw new StorageException("The file could not be stored in the object store");
        } finally {
            removeStagingFile(staged);
        }
    }

    private static long stage(InputStream content, Path target, long size, MessageDigest digest) throws IOException {
        long written = 0;
        try (OutputStream out = Files.newOutputStream(target)) {
            byte[] buffer = new byte[16 * 1024];
            for (int read; (read = content.read(buffer)) != -1; ) {
                written += read;
                if (read == 0 || written > MAX_PUT_BYTES || (size >= 0 && written > size)) {
                    throw new StorageException("File content length is invalid");
                }
                digest.update(buffer, 0, read);
                out.write(buffer, 0, read);
            }
        }
        if (size >= 0 && written != size) {
            throw new StorageException("File content length does not match the expected length");
        }
        return written;
    }

    @Override
    public InputStream open(String key) {
        StorageKeys.validated(key);
        try {
            return client.getObject(request -> request.bucket(bucket).key(key));
        } catch (SdkException exception) {
            if (isMissing(exception)) {
                throw new StoredFileNotFoundException("No stored file for this key");
            }
            throw new StorageException("The stored file could not be opened");
        }
    }

    @Override
    public void delete(String key) {
        StorageKeys.validated(key);
        try {
            client.deleteObject(request -> request.bucket(bucket).key(key));
        } catch (SdkException exception) {
            if (!isMissing(exception)) {
                throw new StorageException("The stored file could not be deleted");
            }
        }
    }

    private static boolean isMissing(SdkException exception) {
        return exception instanceof S3Exception error && error.statusCode() == 404;
    }

    @Override
    public Optional<URI> signedUrl(String key, Duration ttl) {
        return Optional.empty();
    }

    @Override
    public void close() {
        client.close();
    }

    private static void removeStagingFile(Path file) {
        if (file != null) {
            try {
                Files.deleteIfExists(file);
            } catch (IOException error) {
                log.warn("Could not remove temporary object storage staging file: {}", error.getClass().getSimpleName());
            }
        }
    }

    private static String required(String value, String property) {
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("carenexus.storage.s3." + property + " is required");
        }
        return value.strip();
    }
}
