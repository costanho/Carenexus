package com.carenexus.api.common.spi;

/** The visit length to reserve when a new booking does not specify one. */
public interface ConsultationDurationProvider {
    int defaultDurationMinutes(String doctorSystemId);
}
