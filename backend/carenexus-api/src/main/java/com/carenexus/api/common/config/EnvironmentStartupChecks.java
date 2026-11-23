package com.carenexus.api.common.config;

import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.util.Arrays;
import java.util.List;

/**
 * Refuses to start when a developer profile (local, docker, test) is combined with
 * {@code carenexus.environment=staging} or {@code production}. Those profiles load demo users with published
 * passwords, committed development secrets and local provider implementations, none of which may ever serve a
 * shared or real environment. Production also needs an explicit HTTPS browser origin allowlist.
 */
@Component
@Slf4j
public class EnvironmentStartupChecks {

    private final EnvironmentInfo environmentInfo;
    private final String configuredCorsOrigins;

    public EnvironmentStartupChecks(EnvironmentInfo environmentInfo,
                                    @Value("${carenexus.cors.allowed-origins:}") String configuredCorsOrigins) {
        this.environmentInfo = environmentInfo;
        this.configuredCorsOrigins = configuredCorsOrigins;
    }

    @PostConstruct
    void check() {
        String environment = environmentInfo.environment();
        boolean devProfile = environmentInfo.isDevProfile();
        if (devProfile && !EnvironmentInfo.DEVELOPMENT.equals(environment)) {
            throw new IllegalStateException("carenexus.environment=" + environment + " cannot be combined with the "
                    + "local, docker or test profile (they load demo accounts and development secrets). "
                    + "Remove the profile from SPRING_PROFILES_ACTIVE or set CARENEXUS_ENVIRONMENT=development.");
        }
        if (environmentInfo.isProduction()) {
            List<String> origins = Arrays.stream(configuredCorsOrigins.split(","))
                    .map(String::trim).filter(o -> !o.isEmpty()).toList();
            if (origins.isEmpty() || !origins.stream().allMatch(EnvironmentStartupChecks::isHttpsOrigin)) {
                throw new IllegalStateException("Production requires CORS_ALLOWED_ORIGINS to list explicit HTTPS origins "
                        + "without wildcards, credentials, paths, query strings or fragments.");
            }
        }
        log.info("Environment: {} (developer profile: {})", environment, devProfile);
    }

    private static boolean isHttpsOrigin(String origin) {
        try {
            URI uri = URI.create(origin);
            return "https".equalsIgnoreCase(uri.getScheme()) && uri.getHost() != null && uri.getRawUserInfo() == null
                    && !uri.getRawAuthority().endsWith(":") && uri.getPort() != 0 && uri.getPort() <= 65_535
                    && (uri.getRawPath().isEmpty() || "/".equals(uri.getRawPath()))
                    && uri.getRawQuery() == null && uri.getRawFragment() == null;
        } catch (IllegalArgumentException ignored) {
            return false;
        }
    }
}
