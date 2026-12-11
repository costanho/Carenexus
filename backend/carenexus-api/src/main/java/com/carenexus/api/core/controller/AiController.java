package com.carenexus.api.core.controller;

import com.carenexus.api.common.config.UserContext;
import com.carenexus.api.core.service.AiServiceClient;
import com.carenexus.api.common.exception.AuthorizationException;
import com.carenexus.api.common.exception.BadRequestException;
import com.carenexus.api.common.service.AuthorizationService;
import com.carenexus.api.common.service.PatientPermission;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import com.carenexus.api.common.dto.ErrorResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

import java.util.Map;

/**
 * Proxies all AI image-recognition operations to the internal AI service.
 * Frontend never talks to the AI service directly — all calls go through here.
 * JWT authentication is enforced by Spring Security on every endpoint.
 */
@ConditionalOnProperty(name = "ai.service.enabled", havingValue = "true")
@ApiResponse(responseCode = "200", description = "Request succeeded")
@ApiResponse(responseCode = "401", description = "Authentication required",
        content = @Content(mediaType = "application/json", schema = @Schema(implementation = ErrorResponse.class)))
@ApiResponse(responseCode = "403", description = "Access denied",
        content = @Content(mediaType = "application/json", schema = @Schema(implementation = ErrorResponse.class)))
@Tag(name = "Diagnostic imaging", description = "Doctor access to imaging cases and provider availability")
@RestController
@RequestMapping("/api/ai")
@RequiredArgsConstructor
public class AiController {

    private final AiServiceClient aiClient;
    private final UserContext userContext;

    private final AuthorizationService authorization;

    private void requireImagingAccess(Object patient) {
        if (!(patient instanceof String patientId) || patientId.isBlank()) {
            throw new BadRequestException("A patient system ID is required");
        }
        authorization.requirePatientAccess(patientId, PatientPermission.IMAGING);
    }

    private ResponseEntity<Map> authorizedCase(int caseId) {
        ResponseEntity<Map> response = aiClient.getCase(caseId);
        Map<?, ?> data = response.getBody();
        if (data == null || !authorization.currentSystemId().equals(data.get("doctor_system_id"))) {
            throw new AuthorizationException("This imaging case belongs to another clinician");
        }
        requireImagingAccess(data.get("patient_system_id"));
        return response;
    }

    // ── Cases ─────────────────────────────────────────────────────────────────

    @Operation(summary = "Create an imaging case", description = "Available to doctors with access to the patient and case.")
    @PostMapping("/cases")
    public ResponseEntity<Map> createCase(@RequestBody Map<String, Object> body) {
        requireImagingAccess(body.get("patient_system_id"));
        body.put("doctor_system_id", authorization.currentSystemId());
        return aiClient.createCase(body);
    }

    @Operation(summary = "List imaging cases for a patient", description = "Available to doctors with access to the patient and case.")
    @GetMapping("/cases")
    public ResponseEntity<Object[]> listCases(
            @RequestParam String patientSystemId) {
        requireImagingAccess(patientSystemId);
        Object[] cases = aiClient.listCases(patientSystemId).getBody();
        String doctor = authorization.currentSystemId();
        return ResponseEntity.ok(java.util.Arrays.stream(cases == null ? new Object[0] : cases)
                .filter(item -> item instanceof Map<?, ?> data && doctor.equals(data.get("doctor_system_id"))
                        && patientSystemId.equals(data.get("patient_system_id"))).toArray());
    }

    @Operation(summary = "Read an imaging case", description = "Available to doctors with access to the patient and case.")
    @GetMapping("/cases/{caseId}")
    public ResponseEntity<Map> getCase(@PathVariable int caseId) {
        return authorizedCase(caseId);
    }

    @Operation(summary = "Update an imaging case", description = "Available to doctors with access to the patient and case.")
    @PatchMapping("/cases/{caseId}")
    public ResponseEntity<Map> updateCase(
            @PathVariable int caseId,
            @RequestBody Map<String, Object> body) {
        authorizedCase(caseId);
        return aiClient.updateCase(caseId, body);
    }

    // ── X-ray upload ─────────────────────────────────────────────────────────

    @Operation(summary = "Upload a case image", description = "Available to doctors with access to the patient and case.")
    @PostMapping(value = "/cases/{caseId}/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Map> uploadXray(
            @PathVariable int caseId,
            @RequestParam("file") MultipartFile file) throws Exception {
        authorizedCase(caseId);
        return aiClient.uploadXray(caseId, file);
    }

    @Operation(summary = "List images for a case", description = "Available to doctors with access to the patient and case.")
    @GetMapping("/cases/{caseId}/xrays")
    public ResponseEntity<Object[]> getCaseXrays(@PathVariable int caseId) {
        authorizedCase(caseId);
        return aiClient.getCaseXrays(caseId);
    }

    // ── Analysis (streaming SSE) ──────────────────────────────────────────────

    @Operation(summary = "Stream image analysis", description = "Available to doctors with access to the patient and case.")
    @PostMapping(
            value = "/cases/{caseId}/analyse",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE,
            produces = MediaType.TEXT_EVENT_STREAM_VALUE
    )
    public StreamingResponseBody analyseCase(
            @PathVariable int caseId,
            @RequestParam("file") MultipartFile file) throws java.io.IOException {
        // All data must be read in the request thread:
        // - SecurityContext won't propagate into StreamingResponseBody's async thread
        // - MultipartFile backing store may be cleaned up after the request thread returns
        authorizedCase(caseId);
        String callerSystemId = userContext.getCurrentUserSystemId();
        String callerRole     = userContext.getCurrentUserRole();
        byte[] fileBytes      = file.getBytes();
        String filename       = file.getOriginalFilename();
        return outputStream -> aiClient.streamAnalysis(
                caseId, fileBytes, filename, outputStream, callerSystemId, callerRole);
    }

    // ── Report ────────────────────────────────────────────────────────────────

    @Operation(summary = "Generate an imaging report", description = "Available to doctors with access to the patient and case.")
    @PostMapping("/cases/{caseId}/report")
    public ResponseEntity<Map> generateReport(
            @PathVariable int caseId,
            @RequestBody Map<String, Object> body) {
        authorizedCase(caseId);
        return aiClient.generateReport(caseId, body);
    }
}
