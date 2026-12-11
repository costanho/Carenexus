package com.carenexus.api.account.legal.config;

import com.carenexus.api.account.legal.service.LegalService;
import com.carenexus.api.common.config.EnvironmentInfo;
import com.carenexus.api.common.dto.ErrorResponse;
import com.carenexus.api.common.exception.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** The optional server-side gate for accepting the current terms and privacy policy. */
@Configuration
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "carenexus.auth", name = "enforce-current-legal", havingValue = "true")
public class LegalEnforcementConfiguration implements WebMvcConfigurer {

    private final LegalService legalService;
    private final EnvironmentInfo environment;

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        // MVC runs this after Spring Security. The exceptions below remain subject to the usual route,
        // role and ownership checks, and anonymous/provider requests have no user to check.
        registry.addInterceptor(new HandlerInterceptor() {
            @Override
            public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
                if (request.getAttribute("systemId") instanceof String systemId
                        && legalService.isActionRequired(systemId)) {
                    throw new ApiException(HttpStatus.FORBIDDEN, ErrorResponse.LEGAL_ACCEPTANCE_REQUIRED,
                            "Review the current terms and privacy policy to continue.");
                }
                return true;
            }
        }).addPathPatterns("/api/**").excludePathPatterns(
                "/api/auth/**", "/api/legal/**", "/api/integrations/**",
                "/api/users/me", "/api/users/me/legal", "/api/users/me/legal/accept",
                "/api/users/me/password", "/api/users/me/email-change/**",
                "/api/users/me/sessions/**", "/api/users/me/mfa/**",
                "/api/users/me/data-export", "/api/users/me/data-export/{id}/download",
                "/api/users/me/close", "/api/users/me/deletion-request",
                "/api/users/me/deletion-request/{id}/cancel",
                "/api/admin/account-requests/**", "/api/admin/legal/documents"
        );
    }

    @Bean
    ApplicationRunner requireReviewedDocumentsForLegalEnforcement() {
        return args -> {
            if (!environment.isProduction()) return;
            var current = legalService.current();
            if (current.terms() == null || current.privacy() == null
                    || current.terms().pendingLegalReview() || current.privacy().pendingLegalReview()) {
                throw new IllegalStateException(
                        "Publish the reviewed terms and privacy policy before enabling AUTH_ENFORCE_CURRENT_LEGAL.");
            }
        };
    }
}
