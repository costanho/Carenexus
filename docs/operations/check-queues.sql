-- Aggregate queue checks for release triage. Run with psql -X -v ON_ERROR_STOP=1.
-- Pass -v clinic_timezone="$SCHEDULING_TIME_ZONE" when the installation overrides the API default.
\if :{?clinic_timezone}
\else
\set clinic_timezone Africa/Harare
\endif

BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';

SELECT 'outbox_due_over_5m' AS check_name, count(*) AS records
FROM public.outbound_messages
WHERE status = 'PENDING' AND next_attempt_at < CURRENT_TIMESTAMP - interval '5 minutes'
UNION ALL
SELECT 'outbox_failed_created_last_24h', count(*)
FROM public.outbound_messages
WHERE status = 'FAILED' AND created_at >= CURRENT_TIMESTAMP - interval '24 hours'
UNION ALL
SELECT 'payment_pending_over_30m', count(*)
FROM public.payments
WHERE status = 'PENDING'
  AND created_at < (CURRENT_TIMESTAMP AT TIME ZONE :'clinic_timezone') - interval '30 minutes'
UNION ALL
SELECT 'call_session_preparing_over_10m', count(*)
FROM public.call_sessions
WHERE status = 'PREPARING' AND updated_at < CURRENT_TIMESTAMP - interval '10 minutes'
UNION ALL
SELECT 'call_session_failed_last_24h', count(*)
FROM public.call_sessions
WHERE status = 'FAILED' AND updated_at >= CURRENT_TIMESTAMP - interval '24 hours'
UNION ALL
SELECT 'call_job_due_over_5m', count(*)
FROM public.call_jobs
WHERE status = 'PENDING' AND next_attempt_at < CURRENT_TIMESTAMP - interval '5 minutes'
UNION ALL
SELECT 'call_job_failed_last_24h', count(*)
FROM public.call_jobs
WHERE status = 'FAILED' AND completed_at >= CURRENT_TIMESTAMP - interval '24 hours';

COMMIT;
