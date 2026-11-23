package com.carenexus.api.delivery.email;

import com.carenexus.api.delivery.DeliveryException;
import com.carenexus.api.delivery.config.DeliveryProperties.Smtp;
import jakarta.mail.Session;
import jakarta.mail.internet.MimeMessage;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManagerFactory;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.ByteArrayInputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.util.Base64;
import java.util.concurrent.Callable;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

class SmtpEmailSenderTest {

    private static final String RECIPIENT = "patient@example.test";
    private static final String SENDER = "care@example.test";
    private static final String USERNAME = "mailer";
    private static final String PASSWORD = "fixture";
    private static final EmailMessage MESSAGE = new EmailMessage(
            RECIPIENT, "Vérifiez votre adresse", "Verify your email.\n.Link line", "fixture", "42");

    @TempDir
    static Path temp;

    private static SSLContext relayTls;
    private static SSLContext trustedClientTls;

    @BeforeAll
    static void prepareLocalRelayCertificate() throws Exception {
        Path keyStoreFile = temp.resolve("relay.p12");
        Path keytool = Path.of(System.getProperty("java.home"), "bin", "keytool");
        String storePassword = "loopback-test";
        Process generate = new ProcessBuilder(keytool.toString(), "-genkeypair", "-alias", "relay",
                "-keyalg", "EC", "-storetype", "PKCS12", "-keystore", keyStoreFile.toString(),
                "-storepass", storePassword, "-dname", "CN=localhost", "-ext", "SAN=dns:localhost",
                "-validity", "1", "-noprompt").redirectErrorStream(true).start();
        if (!generate.waitFor(20, TimeUnit.SECONDS)) {
            generate.destroyForcibly();
            fail("The local relay certificate was not generated in time");
        }
        assertEquals(0, generate.exitValue(), new String(generate.getInputStream().readAllBytes(), StandardCharsets.UTF_8));

        KeyStore keyStore = KeyStore.getInstance(keyStoreFile.toFile(), storePassword.toCharArray());
        KeyManagerFactory keyManagers = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        keyManagers.init(keyStore, storePassword.toCharArray());
        relayTls = SSLContext.getInstance("TLS");
        relayTls.init(keyManagers.getKeyManagers(), null, null);

        KeyStore trustStore = KeyStore.getInstance("PKCS12");
        trustStore.load(null, null);
        trustStore.setCertificateEntry("relay", keyStore.getCertificate("relay"));
        TrustManagerFactory trustManagers = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        trustManagers.init(trustStore);
        trustedClientTls = SSLContext.getInstance("TLS");
        trustedClientTls.init(null, trustManagers.getTrustManagers(), null);
    }

    @Test
    void sendsPlainTextThroughAnAuthenticatedTlsRelay() throws Exception {
        try (ServerSocket relay = server()) {
            FutureTask<String> captured = serve(() -> exchange(relay, "250 2.1.5 Recipient accepted"));

            try {
                assertNull(sender(relay).send(MESSAGE).providerMessageId());
            } catch (DeliveryException failure) {
                captured.get(5, TimeUnit.SECONDS);
                throw failure;
            }

            byte[] mime = captured.get(5, TimeUnit.SECONDS).getBytes(StandardCharsets.US_ASCII);
            MimeMessage submitted = new MimeMessage(Session.getInstance(new java.util.Properties()),
                    new ByteArrayInputStream(mime));
            assertEquals(SENDER, submitted.getFrom()[0].toString());
            assertEquals(RECIPIENT, submitted.getAllRecipients()[0].toString());
            assertEquals("Vérifiez votre adresse", submitted.getSubject());
            assertTrue(submitted.isMimeType("text/plain"));
            assertEquals("Verify your email.\n.Link line", submitted.getContent().toString()
                    .replace("\r\n", "\n").stripTrailing());
        }
    }

    @ParameterizedTest
    @CsvSource({"450,true", "550,false"})
    void classifiesSmtpRejectionsWithoutKeepingTheAddress(int reply, boolean retryable) throws Exception {
        try (ServerSocket relay = server()) {
            FutureTask<String> exchange = serve(() -> exchange(relay, reply + " Recipient " + RECIPIENT));

            DeliveryException failure = assertThrows(DeliveryException.class, () -> sender(relay).send(MESSAGE));

            assertNull(exchange.get(5, TimeUnit.SECONDS));
            assertEquals(retryable, failure.isRetryable());
            assertEquals("SMTP rejected email (" + reply + ")", failure.getMessage());
        }
    }

    @Test
    void refusesToSendCredentialsToARelayWithoutStartTls() throws Exception {
        try (ServerSocket relay = server()) {
            FutureTask<String> nextCommand = serve(() -> {
                try (Socket client = relay.accept()) {
                    client.setSoTimeout(5_000);
                    BufferedReader in = reader(client);
                    BufferedWriter out = writer(client);
                    reply(out, "220 localhost");
                    assertTrue(in.readLine().startsWith("EHLO "));
                    reply(out, "250-localhost\r\n250 AUTH PLAIN");
                    return in.readLine();
                }
            });

            assertThrows(DeliveryException.class, () -> sender(relay).send(MESSAGE));
            assertNull(nextCommand.get(5, TimeUnit.SECONDS));
        }
    }

    @Test
    void rejectsControlCharactersInEmailHeadersBeforeConnecting() {
        SmtpEmailSender sender = new SmtpEmailSender(settings(1));
        EmailMessage invalid = new EmailMessage(RECIPIENT, "Invalid\r\nBcc: another@example.test",
                "Body", "fixture", "1");

        DeliveryException failure = assertThrows(DeliveryException.class, () -> sender.send(invalid));

        assertEquals("Invalid email subject", failure.getMessage());
        assertFalse(failure.isRetryable());
    }

    private static String exchange(ServerSocket relay, String recipientReply) throws Exception {
        try (Socket client = relay.accept()) {
            client.setSoTimeout(5_000);
            BufferedReader plain = reader(client);
            BufferedWriter plainOut = writer(client);
            reply(plainOut, "220 localhost");
            assertTrue(plain.readLine().startsWith("EHLO "));
            reply(plainOut, "250-localhost\r\n250 STARTTLS");
            assertEquals("STARTTLS", plain.readLine());
            reply(plainOut, "220 Start TLS");

            try (SSLSocket secure = (SSLSocket) relayTls.getSocketFactory()
                    .createSocket(client, "localhost", client.getPort(), false)) {
                secure.setUseClientMode(false);
                secure.startHandshake();
                BufferedReader in = reader(secure);
                BufferedWriter out = writer(secure);
                assertTrue(in.readLine().startsWith("EHLO "));
                reply(out, "250-localhost\r\n250 AUTH PLAIN");
                String auth = in.readLine();
                assertNotNull(auth);
                assertTrue(auth.startsWith("AUTH PLAIN "));
                byte[] credentials = Base64.getDecoder().decode(auth.substring("AUTH PLAIN ".length()));
                String[] fields = new String(credentials, StandardCharsets.UTF_8).split("\0", -1);
                assertEquals(3, fields.length);
                assertTrue(fields[0].isEmpty() || USERNAME.equals(fields[0]));
                assertEquals(USERNAME, fields[1]);
                assertEquals(PASSWORD, fields[2]);
                reply(out, "235 Authentication successful");
                assertEquals("MAIL FROM:<" + SENDER + ">", in.readLine());
                reply(out, "250 Sender accepted");
                assertEquals("RCPT TO:<" + RECIPIENT + ">", in.readLine());
                reply(out, recipientReply);
                if (!recipientReply.startsWith("250 ")) {
                    assertEquals("RSET", in.readLine());
                    reply(out, "250 Reset accepted");
                    return null;
                }
                assertEquals("DATA", in.readLine());
                reply(out, "354 Send message");
                StringBuilder mime = new StringBuilder();
                String line;
                while ((line = in.readLine()) != null && !".".equals(line)) {
                    mime.append(line.startsWith("..") ? line.substring(1) : line).append("\r\n");
                }
                assertEquals(".", line);
                reply(out, "250 Message accepted");
                return mime.toString();
            }
        }
    }

    private static SmtpEmailSender sender(ServerSocket relay) {
        Smtp settings = settings(relay.getLocalPort());
        Session session = SmtpEmailSender.smtpSession(settings);
        session.getProperties().put("mail.smtp.ssl.socketFactory", trustedClientTls.getSocketFactory());
        return new SmtpEmailSender(settings, session);
    }

    private static Smtp settings(int port) {
        Smtp settings = new Smtp();
        settings.setHost("localhost");
        settings.setPort(port);
        settings.setUsername(USERNAME);
        settings.setPassword(PASSWORD);
        settings.setFrom(SENDER);
        settings.setReadTimeoutMs(5_000);
        return settings;
    }

    private static ServerSocket server() throws Exception {
        return new ServerSocket(0, 1, InetAddress.getByName("localhost"));
    }

    private static <T> FutureTask<T> serve(Callable<T> handle) {
        FutureTask<T> task = new FutureTask<>(handle);
        Thread thread = new Thread(task, "loopback-smtp-relay");
        thread.setDaemon(true);
        thread.start();
        return task;
    }

    private static BufferedReader reader(Socket socket) throws Exception {
        return new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
    }

    private static BufferedWriter writer(Socket socket) throws Exception {
        return new BufferedWriter(new OutputStreamWriter(socket.getOutputStream(), StandardCharsets.US_ASCII));
    }

    private static void reply(BufferedWriter writer, String lines) throws Exception {
        writer.write(lines + "\r\n");
        writer.flush();
    }
}
