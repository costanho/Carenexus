package com.carenexus.api.core.controller;

import com.carenexus.api.common.config.UserContext;
import com.carenexus.api.common.exception.AuthorizationException;
import com.carenexus.api.common.service.AuthorizationService;
import com.carenexus.api.common.service.PatientPermission;
import com.carenexus.api.core.service.AiServiceClient;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;

import java.util.HashMap;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class AiControllerTest {
    private final AiServiceClient client = mock(AiServiceClient.class);
    private final AuthorizationService auth = mock(AuthorizationService.class);
    private final AiController controller = new AiController(client, mock(UserContext.class), auth);

    @Test
    void unavailableWithoutProvider() {
        assertEquals(Map.of("available", false), new AiStatusController(Optional.empty()).status());
    }

    @Test
    void caseCreationUsesAuthenticatedDoctorAndChecksPatientAccess() {
        when(auth.currentSystemId()).thenReturn("doctor-a");
        Map<String, Object> request = new HashMap<>(Map.of("doctor_system_id", "other", "patient_system_id", "patient"));
        controller.createCase(request);
        verify(auth).requirePatientAccess("patient", PatientPermission.IMAGING);
        verify(client).createCase(Map.of("doctor_system_id", "doctor-a", "patient_system_id", "patient"));
    }

    @Test
    void cannotReadAnotherDoctorsImages() {
        when(auth.currentSystemId()).thenReturn("doctor-a");
        when(client.getCase(2)).thenReturn(ResponseEntity.ok(Map.of("doctor_system_id", "doctor-b")));
        assertThrows(AuthorizationException.class, () -> controller.getCaseXrays(2));
        verify(client, never()).getCaseXrays(anyInt());
    }

    @Test
    void revokedPatientAccessPreventsCaseUpdates() {
        when(auth.currentSystemId()).thenReturn("doctor-a");
        when(client.getCase(2)).thenReturn(ResponseEntity.ok(Map.of("doctor_system_id", "doctor-a", "patient_system_id", "patient")));
        doThrow(new AuthorizationException("Access denied")).when(auth).requirePatientAccess("patient", PatientPermission.IMAGING);
        assertThrows(AuthorizationException.class, () -> controller.updateCase(2, Map.of()));
        verify(client, never()).updateCase(anyInt(), any());
    }
}
