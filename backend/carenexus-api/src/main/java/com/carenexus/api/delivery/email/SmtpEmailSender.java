package com.carenexus.api.delivery.email;

import com.carenexus.api.delivery.DeliveryException;
import com.carenexus.api.delivery.SendResult;
import com.carenexus.api.delivery.config.DeliveryProperties.Security;
import com.carenexus.api.delivery.config.DeliveryProperties.Smtp;
import jakarta.mail.AuthenticationFailedException;
import jakarta.mail.Message;
import jakarta.mail.MessagingException;
import jakarta.mail.Session;
import jakarta.mail.internet.AddressException;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeMessage;
import org.eclipse.angus.mail.smtp.SMTPAddressFailedException;
import org.eclipse.angus.mail.smtp.SMTPSendFailedException;
import org.eclipse.angus.mail.smtp.SMTPSenderFailedException;
import org.eclipse.angus.mail.smtp.SMTPTransport;

import javax.net.ssl.SSLHandshakeException;
import java.nio.charset.StandardCharsets;
import java.util.Properties;

/** Authenticated, TLS-protected submission to an SMTP relay. */
public final class SmtpEmailSender implements EmailSender {

    public static final String PROVIDER = "smtp";

    private static final String UTF_8 = StandardCharsets.UTF_8.name();
    private static final String PROPERTY_PREFIX = "carenexus.delivery.email.smtp.";

    private final Session session;
    private final String host;
    private final int port;
    private final String username;
    private final String password;
    private final InternetAddress from;

    public SmtpEmailSender(Smtp settings) {
        this(settings, smtpSession(settings));
    }

    SmtpEmailSender(Smtp settings, Session session) {
        this.session = session;
        this.host = required(settings.getHost(), "host").strip();
        if (host.chars().anyMatch(value -> Character.isWhitespace(value) || Character.isISOControl(value))
                || host.contains("/") || host.contains("@")) {
            throw invalid("host", "must be an SMTP hostname");
        }
        this.port = bounded(settings.getPort(), 65_535, "port");
        this.username = required(settings.getUsername(), "username");
        this.password = required(settings.getPassword(), "password");
        try {
            this.from = mailbox(required(settings.getFrom(), "from"));
        } catch (AddressException exception) {
            throw invalid("from", "must be a single email address");
        }
    }

    static Session smtpSession(Smtp settings) {
        Security security = settings.getSecurity();
        if (security == null) {
            throw invalid("security", "must be STARTTLS or TLS");
        }
        boolean startTls = security == Security.STARTTLS;
        Properties properties = new Properties();
        properties.setProperty("mail.smtp.starttls.enable", Boolean.toString(startTls));
        properties.setProperty("mail.smtp.starttls.required", Boolean.toString(startTls));
        properties.setProperty("mail.smtp.ssl.enable", Boolean.toString(!startTls));
        properties.setProperty("mail.smtp.ssl.checkserveridentity", "true");
        properties.setProperty("mail.smtp.auth", "true");
        properties.setProperty("mail.smtp.quitwait", "false");
        properties.setProperty("mail.smtp.connectiontimeout", timeout(settings.getConnectionTimeoutMs(), "connection-timeout-ms"));
        properties.setProperty("mail.smtp.timeout", timeout(settings.getReadTimeoutMs(), "read-timeout-ms"));
        properties.setProperty("mail.smtp.writetimeout", timeout(settings.getWriteTimeoutMs(), "write-timeout-ms"));
        return Session.getInstance(properties);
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
    public SendResult send(EmailMessage message) {
        MimeMessage mail = createMessage(message);
        SMTPTransport transport = null;
        try {
            transport = (SMTPTransport) session.getTransport("smtp");
            transport.connect(host, port, username, password);
            if (!transport.supportsExtension("AUTH") && !transport.supportsExtension("AUTH=LOGIN")) {
                throw new DeliveryException("SMTP relay does not support authentication", false);
            }
            transport.sendMessage(mail, mail.getAllRecipients());
            // SMTP replies can contain recipient addresses and have no portable message-id format.
            return new SendResult(null);
        } catch (MessagingException exception) {
            throw failure(exception, transport);
        } finally {
            close(transport);
        }
    }

    private MimeMessage createMessage(EmailMessage message) {
        String subject = message.subject();
        if (subject == null || subject.chars().anyMatch(Character::isISOControl)) {
            throw new DeliveryException("Invalid email subject", false);
        }
        try {
            MimeMessage mail = new MimeMessage(session);
            mail.setFrom(from);
            mail.setRecipient(Message.RecipientType.TO, mailbox(message.to()));
            mail.setSubject(subject, UTF_8);
            mail.setText(message.textBody() == null ? "" : message.textBody(), UTF_8);
            mail.saveChanges();
            return mail;
        } catch (AddressException exception) {
            throw new DeliveryException("Invalid email recipient", false);
        } catch (MessagingException exception) {
            throw new DeliveryException("Invalid email message", false);
        }
    }

    private static InternetAddress mailbox(String value) throws AddressException {
        if (value == null || value.chars().anyMatch(Character::isISOControl)) {
            throw new AddressException();
        }
        String raw = value.strip();
        InternetAddress address = new InternetAddress(raw, true);
        address.validate();
        if (address.isGroup() || !raw.equals(address.getAddress())) {
            throw new AddressException();
        }
        return address;
    }

    private static DeliveryException failure(MessagingException exception, SMTPTransport transport) {
        for (Throwable cause = exception; cause != null; cause = cause.getCause()) {
            int code = smtpCode(cause);
            if (isRejection(code)) {
                return smtpRejection(code);
            }
            if (cause instanceof SSLHandshakeException) {
                return new DeliveryException("SMTP TLS handshake failed", false);
            }
        }
        int lastCode = transport == null ? 0 : transport.getLastReturnCode();
        if (isRejection(lastCode)) {
            return smtpRejection(lastCode);
        }
        if (exception instanceof AuthenticationFailedException) {
            return new DeliveryException("SMTP authentication failed", false);
        }
        return new DeliveryException("SMTP transport failed", true);
    }

    private static int smtpCode(Throwable cause) {
        if (cause instanceof SMTPAddressFailedException failure) {
            return failure.getReturnCode();
        }
        if (cause instanceof SMTPSenderFailedException failure) {
            return failure.getReturnCode();
        }
        if (cause instanceof SMTPSendFailedException failure) {
            return failure.getReturnCode();
        }
        return 0;
    }

    private static boolean isRejection(int code) {
        return code >= 400 && code < 600;
    }

    private static DeliveryException smtpRejection(int code) {
        return new DeliveryException("SMTP rejected email (" + code + ")", code < 500);
    }

    private static void close(SMTPTransport transport) {
        if (transport == null) {
            return;
        }
        try {
            transport.close();
        } catch (MessagingException ignored) {
            // Failure to close cannot undo relay acceptance and must not cause a duplicate send.
        }
    }

    private static String required(String value, String property) {
        if (value == null || value.isBlank()) {
            throw invalid(property, "is required for the SMTP email provider");
        }
        return value;
    }

    private static String timeout(int value, String property) {
        return Integer.toString(bounded(value, 60_000, property));
    }

    private static int bounded(int value, int max, String property) {
        if (value < 1 || value > max) {
            throw invalid(property, "must be between 1 and " + max);
        }
        return value;
    }

    private static IllegalStateException invalid(String property, String reason) {
        return new IllegalStateException(PROPERTY_PREFIX + property + " " + reason + ".");
    }
}
