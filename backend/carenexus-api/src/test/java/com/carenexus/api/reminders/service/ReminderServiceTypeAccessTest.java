package com.carenexus.api.reminders.service;

import com.carenexus.api.common.exception.AuthorizationException;
import com.carenexus.api.common.exception.ResourceNotFoundException;
import com.carenexus.api.common.service.AuditService;
import com.carenexus.api.common.service.AuthorizationService;
import com.carenexus.api.common.service.PatientPermission;
import com.carenexus.api.core.service.ConsultationService;
import com.carenexus.api.reminders.dto.request.UpdateReminderRequest;
import com.carenexus.api.reminders.model.Reminder;
import com.carenexus.api.reminders.repository.ReminderJdbc;
import com.carenexus.api.reminders.repository.ReminderRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.EnumSet;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Which reminder types a caregiver's grant lets them read ({@link ReminderService#TYPE_PERMISSIONS}), and that the
 * list, edit and delete paths apply it. The database-backed version is ReminderReleaseGateTest.
 */
class ReminderServiceTypeAccessTest {

    private static final String PATIENT = "PAT-00001";

    private final ReminderRepository repository = mock(ReminderRepository.class);
    private final AuthorizationService authorization = mock(AuthorizationService.class);
    private final AuditService audit = mock(AuditService.class);
    private ReminderService service;

    @BeforeEach
    void setUp() {
        service = new ReminderService(repository, mock(ReminderJdbc.class), authorization,
                mock(ConsultationService.class), audit,
                Clock.fixed(Instant.parse("2026-12-14T08:00:00Z"), ZoneOffset.UTC));
        when(authorization.currentSystemId()).thenReturn("CGV-00001");
        when(repository.findForPatientOfTypes(any(), any(), anyCollection(), any()))
                .thenAnswer(call -> org.springframework.data.domain.Page.empty(call.getArgument(3)));
        when(repository.findForPatient(any(), any(), any()))
                .thenAnswer(call -> org.springframework.data.domain.Page.empty(call.getArgument(2)));
    }

    private void caregiverWith(PatientPermission... granted) {
        Set<PatientPermission> set = granted.length == 0 ? EnumSet.noneOf(PatientPermission.class)
                : EnumSet.of(granted[0], granted);
        when(authorization.currentRole()).thenReturn(AuthorizationService.CAREGIVER);
        when(authorization.canAccessPatient(eq(PATIENT), any()))
                .thenAnswer(call -> set.contains(call.<PatientPermission>getArgument(1)));
    }

    @SuppressWarnings("unchecked")
    private Set<String> listedTypes() {
        service.listForPatient(PATIENT, null, 0, 20);
        ArgumentCaptor<Collection<String>> types = ArgumentCaptor.forClass(Collection.class);
        verify(repository).findForPatientOfTypes(eq(PATIENT), isNull(), types.capture(), any());
        return Set.copyOf(types.getValue());
    }

    @Test
    void eachTypeFollowsItsGrantFlag() {
        caregiverWith(PatientPermission.MEDICATIONS);
        assertEquals(Set.of(Reminder.TYPE_MEDICATION), listedTypes());
    }

    @Test
    void labFollowUpsNeedLabResultsOrImaging_checkInsNeedConsultationsOrHealthMetrics() {
        caregiverWith(PatientPermission.IMAGING, PatientPermission.HEALTH_METRICS);
        assertEquals(Set.of(Reminder.TYPE_LAB_FOLLOWUP, Reminder.TYPE_CHECK_IN, Reminder.TYPE_VITAL_SIGN),
                listedTypes());
    }

    @Test
    void everyTypeHasAMapping() {
        assertEquals(Set.copyOf(Reminder.TYPES), ReminderService.TYPE_PERMISSIONS.keySet());
    }

    @Test
    void aGrantCoveringNoTypeListsNothingWithoutQuerying() {
        caregiverWith();
        assertTrue(service.listForPatient(PATIENT, null, 0, 20).getContent().isEmpty());
        verify(repository, never()).findForPatientOfTypes(any(), any(), anyCollection(), any());
        verify(repository, never()).findForPatient(any(), any(), any());
    }

    @Test
    void patientsAreNotFilteredByType() {
        when(authorization.currentRole()).thenReturn(AuthorizationService.PATIENT);
        service.listForPatient(PATIENT, true, 0, 20);
        verify(repository).findForPatient(eq(PATIENT), eq(true), any());
        verify(repository, never()).findForPatientOfTypes(any(), any(), anyCollection(), any());
    }

    private Reminder reminder(String type) {
        return Reminder.builder()
                .reminderId(7)
                .patientSystemId(PATIENT)
                .recipientSystemId(PATIENT)
                .createdBySystemId(PATIENT)
                .type(type)
                .title("t")
                .message("m")
                .reminderTime(LocalTime.of(8, 0))
                .frequency(Reminder.FREQUENCY_DAILY)
                .startDate(LocalDate.of(2026, 12, 15))
                .isActive(true)
                .sourceType(Reminder.SOURCE_MANUAL)
                .build();
    }

    @Test
    void editOrDeleteOfAnUncoveredTypeIsNotFound() {
        caregiverWith(PatientPermission.MANAGE_CARE_PLAN);
        when(repository.findByIdForUpdate(7)).thenReturn(Optional.of(reminder(Reminder.TYPE_MEDICATION)));
        UpdateReminderRequest pause = new UpdateReminderRequest(null, null, null, null, null, null, null, null,
                false);
        assertThrows(ResourceNotFoundException.class, () -> service.update(7, pause));
        assertThrows(ResourceNotFoundException.class, () -> service.delete(7));
        verify(repository, never()).save(any());
        verify(repository, never()).delete(any());
    }

    @Test
    void retypingToAnUncoveredTypeIsRefusedAndAudited() {
        caregiverWith(PatientPermission.MANAGE_CARE_PLAN, PatientPermission.CARE_PLANS);
        when(repository.findByIdForUpdate(7)).thenReturn(Optional.of(reminder(Reminder.TYPE_CARE_PLAN)));
        UpdateReminderRequest retype = new UpdateReminderRequest(Reminder.TYPE_MEDICATION, null, null, null, null,
                null, null, null, null);
        assertThrows(AuthorizationException.class, () -> service.update(7, retype));
        verify(audit).logAccessDenied(eq("CGV-00001"), eq(ReminderService.RESOURCE), eq(7), eq(PATIENT), isNull(),
                any());
        verify(repository, never()).save(any());
    }
}
