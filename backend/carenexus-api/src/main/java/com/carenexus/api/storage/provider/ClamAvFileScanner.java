package com.carenexus.api.storage.provider;

import com.carenexus.api.storage.FileScanner;
import com.carenexus.api.storage.ScanResult;
import com.carenexus.api.storage.StorageException;
import com.carenexus.api.storage.config.StorageProperties.ClamAv;

import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** Scanner for the ClamAV daemon's chunked INSTREAM protocol. */
public final class ClamAvFileScanner implements FileScanner {

    public static final String PROVIDER = "clamav";

    private static final byte[] COMMAND = "zINSTREAM\0".getBytes(StandardCharsets.US_ASCII);
    private static final Set<String> LOOPBACK = Set.of("127.0.0.1", "localhost", "::1", "[::1]");
    private static final int MAX_REPLY_BYTES = 1_024;
    private static final ScheduledThreadPoolExecutor DEADLINES = deadlines();

    private final String host;
    private final int port;
    private final boolean tls;
    private final int timeoutMs;
    private final int maxBytes;

    public ClamAvFileScanner(ClamAv settings) {
        if (settings.getHost() == null || settings.getHost().isBlank()) {
            throw new IllegalStateException("carenexus.storage.clamav.host is required");
        }
        host = settings.getHost().strip();
        port = settings.getPort();
        tls = settings.isTls();
        timeoutMs = settings.getTimeoutMs();
        maxBytes = settings.getMaxBytes();
        if (port < 1 || port > 65_535 || timeoutMs < 1 || timeoutMs > 60_000 || maxBytes < 1) {
            throw new IllegalStateException("Invalid ClamAV port, timeout or upload size limit");
        }
        if (!tls && !LOOPBACK.contains(host.toLowerCase(Locale.ROOT))) {
            throw new IllegalStateException("Off-host ClamAV requires STORAGE_CLAMAV_TLS=true");
        }
    }

    @Override
    public String providerName() {
        return PROVIDER;
    }

    @Override
    public ScanResult scan(InputStream content, String declaredContentType, String filename) {
        if (content == null) {
            throw new StorageException("No content to scan");
        }
        try (Socket socket = newSocket()) {
            ScheduledFuture<?> deadline = DEADLINES.schedule(() -> close(socket), timeoutMs, TimeUnit.MILLISECONDS);
            try {
                connect(socket);
                String detectedType = sendContent(socket, content);
                return verdict(socket.getInputStream(), detectedType);
            } finally {
                deadline.cancel(false);
            }
        } catch (IOException exception) {
            throw new StorageException("Malware scan could not be completed", exception);
        }
    }

    private Socket newSocket() throws IOException {
        if (!tls) {
            return new Socket();
        }
        SSLSocket socket = (SSLSocket) SSLSocketFactory.getDefault().createSocket();
        SSLParameters parameters = socket.getSSLParameters();
        parameters.setEndpointIdentificationAlgorithm("HTTPS");
        socket.setSSLParameters(parameters);
        return socket;
    }

    private void connect(Socket socket) throws IOException {
        InetSocketAddress target = new InetSocketAddress(host, port);
        if (!tls && (target.getAddress() == null || !target.getAddress().isLoopbackAddress())) {
            throw new StorageException("ClamAV must use a loopback address without TLS");
        }
        socket.connect(target, timeoutMs);
        socket.setSoTimeout(timeoutMs);
    }

    private String sendContent(Socket socket, InputStream content) throws IOException {
        DataOutputStream out = new DataOutputStream(new BufferedOutputStream(socket.getOutputStream()));
        out.write(COMMAND);
        byte[] header = new byte[LocalFileScanner.HEADER_SIZE];
        byte[] buffer = new byte[16 * 1024];
        int headerLength = 0;
        int bytes = 0;
        for (int read; (read = content.read(buffer)) != -1; ) {
            if (read == 0) {
                throw new StorageException("File could not be read for malware scanning");
            }
            if (read > maxBytes - bytes) {
                throw new StorageException("File exceeds the malware scan size limit");
            }
            bytes += read;
            int headerBytes = Math.min(read, header.length - headerLength);
            System.arraycopy(buffer, 0, header, headerLength, headerBytes);
            headerLength += headerBytes;
            out.writeInt(read);
            out.write(buffer, 0, read);
        }
        out.writeInt(0);
        out.flush();
        return LocalFileScanner.detect(header, headerLength);
    }

    private static ScanResult verdict(InputStream input, String detectedType) throws IOException {
        ByteArrayOutputStream response = new ByteArrayOutputStream();
        for (int i = 0; i < MAX_REPLY_BYTES; i++) {
            int next = input.read();
            if (next == -1) {
                break;
            }
            if (next == 0) {
                String reply = response.toString(StandardCharsets.US_ASCII);
                if ("stream: OK".equals(reply)) {
                    return new ScanResult(true, detectedType, null);
                }
                if (reply.startsWith("stream: ") && reply.endsWith(" FOUND")) {
                    return new ScanResult(false, detectedType, "Malware signature found");
                }
                break;
            }
            response.write(next);
        }
        throw new StorageException("Malware scanner did not return a valid verdict");
    }

    private static ScheduledThreadPoolExecutor deadlines() {
        ScheduledThreadPoolExecutor executor = new ScheduledThreadPoolExecutor(1, task -> {
            Thread thread = new Thread(task, "clamav-scan-deadline");
            thread.setDaemon(true);
            return thread;
        });
        executor.setRemoveOnCancelPolicy(true);
        return executor;
    }

    private static void close(Socket socket) {
        try {
            socket.close();
        } catch (IOException ignored) {
            // A deadline only needs to interrupt the active exchange.
        }
    }
}
