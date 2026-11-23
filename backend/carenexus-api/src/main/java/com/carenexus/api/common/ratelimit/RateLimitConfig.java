package com.carenexus.api.common.ratelimit;

import com.carenexus.api.common.config.EnvironmentInfo;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Clock;
import java.util.Locale;

/**
 * Selects the per-instance memory store or a shared Redis store unless another {@link RateLimiter} is supplied.
 */
@Configuration
@EnableConfigurationProperties(RateLimitProperties.class)
@Slf4j
public class RateLimitConfig {

    static final String STORE_MEMORY = "memory";
    static final String STORE_REDIS = "redis";

    @Bean
    @ConditionalOnMissingBean(RateLimiter.class)
    public RateLimiter rateLimiter(RateLimitProperties properties, Clock clock, EnvironmentInfo environmentInfo) {
        String store = properties.getStore() == null ? "" : properties.getStore().trim().toLowerCase(Locale.ROOT);
        if (STORE_REDIS.equals(store)) {
            return new RedisRateLimiter(properties, environmentInfo);
        }
        if (!STORE_MEMORY.equals(store)) {
            throw new IllegalStateException("Unsupported carenexus.rate-limit.store. Use 'memory' or 'redis'.");
        }
        if (!environmentInfo.isDevProfile()) {
            log.warn("Rate limits use the in-memory store (environment: {}): rate limits are counted per API instance. "
                    + "With several instances behind a load balancer each one counts separately.",
                    environmentInfo.environment());
        }
        return new InMemoryRateLimiter(properties, clock);
    }
}
