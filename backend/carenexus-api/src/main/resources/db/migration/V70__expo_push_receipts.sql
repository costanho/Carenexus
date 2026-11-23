-- A registration generation changes on every refresh or reassignment. A late
-- delivery receipt must not remove a newer registration of the same device.
ALTER TABLE push_devices
    ADD COLUMN registration_generation UUID NOT NULL DEFAULT gen_random_uuid();

-- Keep only the opaque receipt and exact registration identifiers needed to
-- check it. Avoid a foreign key that would block unregistering a device while
-- a worker records the response to an already dispatched push request.
CREATE TABLE expo_push_receipts (
    ticket_id                VARCHAR(200) PRIMARY KEY,
    device_id                INTEGER NOT NULL,
    registration_generation  UUID NOT NULL,
    attempts                 INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at          TIMESTAMPTZ NOT NULL,
    expires_at               TIMESTAMPTZ NOT NULL
);

CREATE INDEX idx_expo_push_receipts_due ON expo_push_receipts (next_attempt_at);
CREATE INDEX idx_expo_push_receipts_expires ON expo_push_receipts (expires_at);
