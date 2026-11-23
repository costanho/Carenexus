package com.carenexus.api.common.ratelimit;

import com.carenexus.api.common.config.EnvironmentInfo;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import java.time.Clock;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Store selection without a Spring context.
 */
public class RateLimitConfigTest {

    private static EnvironmentInfo info(String environment, String... profiles) {
        MockEnvironment spring = new MockEnvironment();
        spring.setActiveProfiles(profiles);
        return new EnvironmentInfo(spring, environment);
    }

    @Test
    void memoryStore_startsInEveryEnvironment_withoutAllowLocalProviders() {
        RateLimitConfig config = new RateLimitConfig();
        for (EnvironmentInfo environment : new EnvironmentInfo[]{
                info("production"), info("staging"), info("development"), info("development", "local"),
                info("development", "test")}) {
            RateLimiter limiter = config.rateLimiter(new RateLimitProperties(), Clock.systemUTC(), environment);
            assertInstanceOf(InMemoryRateLimiter.class, limiter, environment.environment());
            assertTrue(limiter.tryAcquire("default", "PAT-00001").allowed());
        }
    }

    @Test
    void storeName_isTrimmedAndCaseInsensitive() {
        RateLimitProperties properties = new RateLimitProperties();
        properties.setStore("  Memory ");
        assertInstanceOf(InMemoryRateLimiter.class,
                new RateLimitConfig().rateLimiter(properties, Clock.systemUTC(), info("production")));
    }

    @Test
    void unknownOrBlankStore_failsStartup() {
        for (String store : new String[]{"redis-typo", "", null}) {
            RateLimitProperties properties = new RateLimitProperties();
            properties.setStore(store);
            IllegalStateException ex = assertThrows(IllegalStateException.class,
                    () -> new RateLimitConfig().rateLimiter(properties, Clock.systemUTC(), info("development", "test")),
                    String.valueOf(store));
            assertTrue(ex.getMessage().contains("carenexus.rate-limit.store"));
        }
    }

    @Test
    void selectingRedisRequiresAnExplicitConnectionUrl() {
        RateLimitProperties properties = new RateLimitProperties();
        properties.setStore("redis");

        IllegalStateException error = assertThrows(IllegalStateException.class,
                () -> new RateLimitConfig().rateLimiter(properties, Clock.systemUTC(), info("production")));

        assertTrue(error.getMessage().contains("RATE_LIMIT_REDIS_URL"));
    }

    @Test
    void productionRejectsPlaintextRedisWithoutExposingCredentials() {
        RateLimitProperties properties = new RateLimitProperties();
        properties.setStore("redis");
        properties.getRedis().setUrl("redis://:fixture-private@redis.example.test:6379");

        IllegalStateException error = assertThrows(IllegalStateException.class,
                () -> new RateLimitConfig().rateLimiter(properties, Clock.systemUTC(), info("production")));

        assertTrue(error.getMessage().contains("rediss://"));
        assertFalse(error.getMessage().contains("fixture-private"));
    }
}
