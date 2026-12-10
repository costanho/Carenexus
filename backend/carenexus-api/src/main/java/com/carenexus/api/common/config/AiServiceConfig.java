package com.carenexus.api.common.config;

import org.apache.hc.client5.http.classic.HttpClient;
import org.apache.hc.client5.http.config.RequestConfig;
import org.apache.hc.client5.http.impl.classic.HttpClientBuilder;
import org.apache.hc.core5.util.Timeout;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.client.HttpComponentsClientHttpRequestFactory;
import org.springframework.web.client.RestTemplate;

@Configuration
@ConditionalOnProperty(name = "ai.service.enabled", havingValue = "true")
public class AiServiceConfig {

    @Value("${ai.service.url}")
    public String aiServiceUrl;

    @Value("${ai.service.internal-key}")
    public String aiInternalKey;

    @Bean("aiRestTemplate")
    public RestTemplate aiRestTemplate() {
        if (aiServiceUrl.isBlank() || aiInternalKey.isBlank()) {
            throw new IllegalStateException("AI_SERVICE_URL and AI_INTERNAL_KEY are required for the imaging provider");
        }
        RequestConfig requestConfig = RequestConfig.custom()
                .setConnectTimeout(Timeout.ofSeconds(10))
                .setResponseTimeout(Timeout.ofMinutes(20))
                .build();
        HttpClient httpClient = HttpClientBuilder.create()
                .setDefaultRequestConfig(requestConfig)
                .build();
        return new RestTemplate(new HttpComponentsClientHttpRequestFactory(httpClient));
    }
}
