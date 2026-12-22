-- Existing templates and clients without an explicit duration use their original start interval.
-- Keeping the column nullable also supports older API instances writing during a rolling deployment.
ALTER TABLE doctor_availability
    ADD COLUMN consultation_minutes INTEGER
    CONSTRAINT doctor_availability_consultation_minutes_check
    CHECK (consultation_minutes BETWEEN 5 AND 240 AND consultation_minutes % 5 = 0);

COMMENT ON COLUMN doctor_availability.consultation_minutes IS
    'Default visit duration for this doctor. NULL uses slot_minutes (the interval between starts).';
