package com.carenexus.api.common.ratelimit;

import com.carenexus.api.common.config.EnvironmentInfo;
import com.carenexus.api.common.dto.ErrorResponse;
import com.carenexus.api.common.exception.ApiException;
import io.lettuce.core.ClientOptions;
import io.lettuce.core.RedisClient;
import io.lettuce.core.RedisException;
import io.lettuce.core.RedisURI;
import io.lettuce.core.ScriptOutputType;
import io.lettuce.core.SocketOptions;
import io.lettuce.core.SslVerifyMode;
import io.lettuce.core.TimeoutOptions;
import io.lettuce.core.api.StatefulRedisConnection;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.HexFormat;
import java.util.Set;

/** One shared, fixed-window counter per bucket and caller. Redis owns the window clock and expiration. */
@Slf4j
public final class RedisRateLimiter implements RateLimiter, AutoCloseable {

    private static final Set<String> LOOPBACK = Set.of("localhost", "127.0.0.1", "::1", "[::1]");

    // Only the first request attaches an expiry. Denied attempts never extend an existing window.
    private static final String ACQUIRE = """
            local value = redis.call('GET', KEYS[1])
            if not value then
                redis.call('SET', KEYS[1], 1, 'PX', ARGV[2])
                return 0
            end
            local count = tonumber(value)
            local limit = tonumber(ARGV[1])
            local ttl = redis.call('PTTL', KEYS[1])
            if not count or count < 1 or ttl < 0 then
                return redis.error_reply('invalid rate limit window')
            end
            if count <= limit then
                count = redis.call('INCR', KEYS[1])
            end
            if count <= limit then return 0 end
            return math.max(ttl, 1)
            """;

    private final RateLimitProperties properties;
    private final String keyPrefix;
    private final RedisClient client;
    private final StatefulRedisConnection<String, String> connection;

    RedisRateLimiter(RateLimitProperties properties, EnvironmentInfo environment) {
        this.properties = properties;
        RateLimitProperties.Redis settings = properties.getRedis();
        if (settings.getKeyPrefix() == null || !settings.getKeyPrefix().matches("[A-Za-z0-9:._-]{1,80}")) {
            throw new IllegalStateException("Invalid RATE_LIMIT_REDIS_KEY_PREFIX");
        }
        keyPrefix = settings.getKeyPrefix();
        if (settings.getTimeoutMs() < 1 || settings.getTimeoutMs() > 10_000) {
            throw new IllegalStateException("RATE_LIMIT_REDIS_TIMEOUT_MS must be between 1 and 10000");
        }
        Duration timeout = Duration.ofMillis(settings.getTimeoutMs());
        RedisURI endpoint = endpoint(settings.getUrl(), environment);
        endpoint.setTimeout(timeout);
        endpoint.setVerifyPeer(SslVerifyMode.FULL);
        client = RedisClient.create(endpoint);
        client.setOptions(ClientOptions.builder().autoReconnect(true)
                .disconnectedBehavior(ClientOptions.DisconnectedBehavior.REJECT_COMMANDS)
                .requestQueueSize(1_000)
                .socketOptions(SocketOptions.builder().connectTimeout(timeout).build())
                .timeoutOptions(TimeoutOptions.enabled(timeout))
                .build());
        try {
            connection = client.connect();
        } catch (RedisException failure) {
            client.shutdown();
            throw new IllegalStateException("Could not connect to the Redis rate limit store");
        }
    }

    @Override
    public RateDecision tryAcquire(String bucket, String key) {
        RateLimitProperties.Limit limit = properties.resolve(bucket);
        String redisKey = key(bucket, key);
        String window = Long.toString(Math.multiplyExact(limit.windowSeconds(), 1_000L));
        if (!connection.isOpen()) {
            throw unavailable();
        }
        try {
            Long ttl = connection.sync().eval(ACQUIRE, ScriptOutputType.INTEGER,
                    new String[] {redisKey}, Integer.toString(limit.limit()), window);
            if (ttl == null || ttl < 0) {
                throw unavailable();
            }
            return ttl == 0 ? RateDecision.allow() : RateDecision.deny(1 + (ttl - 1) / 1_000);
        } catch (RedisException | IllegalStateException failure) {
            // A store outage must not turn protected routes into unlimited requests.
            throw unavailable();
        }
    }

    @Override
    public void reset(String bucket, String key) {
        if (!properties.isEnabled() || !connection.isOpen()) {
            return;
        }
        String redisKey = key(bucket, key);
        try {
            connection.sync().del(redisKey);
        } catch (RedisException | IllegalStateException failure) {
            // Keep the existing window when reset fails. Surrounding work such as password changes can still succeed.
            log.warn("Could not reset a Redis rate-limit bucket. Its existing window will expire normally.");
        }
    }

    private static ApiException unavailable() {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, ErrorResponse.PROVIDER_UNAVAILABLE,
                "Request limits are temporarily unavailable. Please try again later.");
    }

    private String key(String bucket, String caller) {
        String input = (bucket == null ? "" : bucket) + '\u0000' + (caller == null ? "" : caller);
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8));
            return keyPrefix + ":" + HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException failure) {
            throw new IllegalStateException("SHA-256 is not available", failure);
        }
    }

    private static RedisURI endpoint(String value, EnvironmentInfo environment) {
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("RATE_LIMIT_REDIS_URL is required when RATE_LIMIT_STORE=redis");
        }
        try {
            URI uri = URI.create(value.strip());
            String host = uri.getHost();
            boolean localDevelopment = EnvironmentInfo.DEVELOPMENT.equals(environment.environment())
                    && host != null && LOOPBACK.contains(host);
            if (host != null && ("rediss".equals(uri.getScheme())
                    || (localDevelopment && "redis".equals(uri.getScheme())))) {
                return RedisURI.create(uri);
            }
        } catch (IllegalArgumentException ignored) {
            // The configured URL can contain credentials. Never echo it or the parser exception.
        }
        throw new IllegalStateException("RATE_LIMIT_REDIS_URL must use rediss:// outside development loopback");
    }

    @Override
    public void close() {
        connection.close();
        client.shutdown();
    }
}
