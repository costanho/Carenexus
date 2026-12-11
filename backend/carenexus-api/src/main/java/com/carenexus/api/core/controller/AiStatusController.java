package com.carenexus.api.core.controller;

import com.carenexus.api.core.service.AiServiceClient;
import com.carenexus.api.common.dto.ErrorResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;
import java.util.Optional;

@ApiResponse(responseCode = "200", description = "Request succeeded")
@ApiResponse(responseCode = "401", description = "Authentication required",
        content = @Content(mediaType = "application/json", schema = @Schema(implementation = ErrorResponse.class)))
@ApiResponse(responseCode = "403", description = "Access denied",
        content = @Content(mediaType = "application/json", schema = @Schema(implementation = ErrorResponse.class)))
@Tag(name = "Diagnostic imaging", description = "Doctor access to imaging cases and provider availability")
@RestController
@RequiredArgsConstructor
public class AiStatusController {
    private final Optional<AiServiceClient> client;

    @Operation(summary = "Check imaging provider availability", description = "Available to doctors.")
    @GetMapping("/api/ai/status")
    public Map<String, Boolean> status() {
        return Map.of("available", client.map(AiServiceClient::ready).orElse(false));
    }
}
