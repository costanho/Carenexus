package com.carenexus.api.billing.payment;

import com.carenexus.api.billing.invoice.InvoiceService;
import com.carenexus.api.billing.model.Payment;
import com.carenexus.api.billing.payment.dto.RefundPaymentRequest;
import com.carenexus.api.billing.provider.ManualPaymentGateway;
import com.carenexus.api.billing.repository.PaymentRepository;
import com.carenexus.api.common.exception.ConflictException;
import com.carenexus.api.common.service.AuditService;
import com.carenexus.api.common.service.AuthorizationService;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Clock;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class PaymentRefundServiceTest {

    @Test
    void refusesALegacyPaymentWithNoRecordedMethodBeforeReversingTheInvoice() {
        PaymentRepository payments = mock(PaymentRepository.class);
        InvoiceService invoices = mock(InvoiceService.class);
        PaymentSettlement settlement = mock(PaymentSettlement.class);
        AuditService audit = mock(AuditService.class);
        PaymentRefundService service = new PaymentRefundService(payments, invoices, new ManualPaymentGateway(),
                settlement, mock(PaymentResponseMapper.class), mock(AuthorizationService.class), audit,
                Clock.systemUTC());
        Payment payment = Payment.builder().paymentId(9).invoiceId(10).amount(new BigDecimal("25.00"))
                .status(Payment.STATUS_COMPLETED).build();
        when(payments.findByIdForUpdate(9)).thenReturn(Optional.of(payment));

        ConflictException conflict = assertThrows(ConflictException.class,
                () -> service.refund(9, new RefundPaymentRequest(null, "Duplicate"), null));

        assertEquals("This payment has no recorded method", conflict.getMessage());
        verify(payments).findByIdForUpdate(9);
        verifyNoMoreInteractions(payments);
        verifyNoInteractions(invoices, settlement, audit);
    }
}
