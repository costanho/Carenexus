package com.carenexus.api.common.ratelimit;

import com.carenexus.api.common.config.EnvironmentInfo;
import com.carenexus.api.common.exception.ApiException;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.env.MockEnvironment;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.utility.DockerImageName;

import java.time.Duration;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.IntStream;

import static org.junit.jupiter.api.Assertions.*;

class RedisRateLimiterTest {

    // A disposable local fixture is useful when Docker is unavailable on an engineer's machine.
    private static final String EXISTING_FIXTURE = System.getProperty("carenexus.test.redis-url");
    private static final String FIXTURE_PASSWORD = "loopback-fixture";
    private static final int REDIS_PORT = 6_379;
    private static final GenericContainer<?> REDIS = new GenericContainer<>(DockerImageName.parse("redis:7-alpine"))
            .withExposedPorts(REDIS_PORT)
            .withCommand("redis-server", "--save", "", "--appendonly", "no", "--requirepass", FIXTURE_PASSWORD);

    @BeforeAll
    static void startRedis() {
        if (EXISTING_FIXTURE == null) {
            REDIS.start();
        }
    }

    @AfterAll
    static void stopRedis() {
        if (EXISTING_FIXTURE == null) {
            REDIS.stop();
        }
    }

    @Test
    void concurrentReplicasShareOneAllowanceAndResetTheSameBucket() throws Exception {
        try (RedisRateLimiter first = limiter(5, 10); RedisRateLimiter second = limiter(5, 10)) {
            ExecutorService pool = Executors.newFixedThreadPool(8);
            try {
                var calls = IntStream.range(0, 16).<Callable<RateDecision>>mapToObj(i -> () ->
                        (i % 2 == 0 ? first : second).tryAcquire("default", "same-account")).toList();
                int allowed = 0;
                for (Future<RateDecision> result : pool.invokeAll(calls)) {
                    RateDecision decision = result.get();
                    if (decision.allowed()) {
                        allowed++;
                    } else {
                        assertTrue(decision.retryAfterSeconds() > 0 && decision.retryAfterSeconds() <= 10);
                    }
                }
                assertEquals(5, allowed);
            } finally {
                pool.shutdownNow();
            }
            assertTrue(second.tryAcquire("default", "another-account").allowed());
            assertFalse(second.tryAcquire("default", "same-account").allowed());
            first.reset("default", "same-account");
            assertTrue(second.tryAcquire("default", "same-account").allowed());
        }
    }

    @Test
    void deniedRequestsDoNotExtendTheCurrentWindow() {
        try (RedisRateLimiter limiter = limiter(1, 1)) {
            assertTrue(limiter.tryAcquire("default", "expires").allowed());
            assertEquals(RateDecision.deny(1), limiter.tryAcquire("default", "expires"));
            assertTimeoutPreemptively(Duration.ofSeconds(4), () -> {
                while (!limiter.tryAcquire("default", "expires").allowed()) {
                    Thread.sleep(50);
                }
            });
        }
    }

    @Test
    void anUnavailableConnectionDoesNotBypassRateLimits() {
        RedisRateLimiter limiter = limiter(1, 60);
        limiter.close();

        ApiException response = assertThrows(ApiException.class, () -> limiter.tryAcquire("default", "caller"));
        assertEquals(HttpStatus.SERVICE_UNAVAILABLE, response.getStatus());
        assertEquals("PROVIDER_UNAVAILABLE", response.getCode());
        assertDoesNotThrow(() -> limiter.reset("default", "caller"));
    }

    private static RedisRateLimiter limiter(int limit, long windowSeconds) {
        RateLimitProperties properties = new RateLimitProperties();
        RateLimitProperties.Bucket bucket = new RateLimitProperties.Bucket();
        bucket.setLimit(limit);
        bucket.setWindowSeconds(windowSeconds);
        properties.getBuckets().put("default", bucket);
        String fixture = EXISTING_FIXTURE == null
                ? "redis://:" + FIXTURE_PASSWORD + "@" + REDIS.getHost() + ":" + REDIS.getMappedPort(REDIS_PORT)
                : EXISTING_FIXTURE;
        properties.getRedis().setUrl(fixture);
        properties.getRedis().setTimeoutMs(3_000);
        return new RedisRateLimiter(properties, new EnvironmentInfo(new MockEnvironment(), "development"));
    }
}
