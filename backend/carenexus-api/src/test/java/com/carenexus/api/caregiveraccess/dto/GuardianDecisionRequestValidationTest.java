package com.carenexus.api.caregiveraccess.dto;

import com.carenexus.api.caregiveraccess.dto.request.GuardianDecisionRequest;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import jakarta.validation.ValidatorFactory;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** The administrator's dependantEmail follows the rules of account emails (V72). */
class GuardianDecisionRequestValidationTest {

    private static ValidatorFactory factory;
    private static Validator validator;

    @BeforeAll
    static void setUp() {
        factory = Validation.buildDefaultValidatorFactory();
        validator = factory.getValidator();
    }

    @AfterAll
    static void tearDown() {
        factory.close();
    }

    @Test
    void aValidAddress_isTrimmed_andAccepted() {
        GuardianDecisionRequest request = new GuardianDecisionRequest(null, "  Kuda.Own@Example.com ");
        assertEquals("Kuda.Own@Example.com", request.dependantEmail());
        assertTrue(validator.validate(request).isEmpty());
    }

    @Test
    void aBlankAddress_countsAsMissing() {
        assertNull(new GuardianDecisionRequest(null, "   ").dependantEmail());
        assertTrue(validator.validate(new GuardianDecisionRequest(null, "   ")).isEmpty());
    }

    @Test
    void badAddresses_reportOneErrorOnTheField() {
        for (String bad : List.of("kuda.own@example", "kuda own@example.com", "kuda.example.com",
                "k".repeat(139) + "@example.com")) {
            Set<ConstraintViolation<GuardianDecisionRequest>> violations =
                    validator.validate(new GuardianDecisionRequest(null, bad));
            assertEquals(1, violations.size(), bad + " " + violations);
            assertEquals("dependantEmail", violations.iterator().next().getPropertyPath().toString(), bad);
        }
    }

    @Test
    void anAddressOf150Characters_isAccepted() {
        String email = "k".repeat(138) + "@example.com";
        assertEquals(150, email.length());
        assertTrue(validator.validate(new GuardianDecisionRequest(null, email)).isEmpty());
    }
}
