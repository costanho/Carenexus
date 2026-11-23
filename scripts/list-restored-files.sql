-- Run with psql -Xq and ON_ERROR_STOP on an isolated, restored database.
-- recovery_at is the approved snapshot timestamp with its UTC offset.
BEGIN READ ONLY;

SELECT (CASE
    WHEN :'recovery_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
    THEN :'recovery_at'
    ELSE 'Expected an RFC 3339 recovery timestamp with a UTC offset'
END)::timestamptz AT TIME ZONE :'clinic_timezone' AS clinic_recovery_at
\gset

COPY (
    SELECT CASE
               WHEN storage_key IS NOT NULL THEN 'document'
               WHEN file_url ~ '[^[:space:]]' THEN 'legacy_document'
               ELSE 'invalid'
           END AS kind,
           storage_key,
           CASE WHEN storage_key IS NOT NULL THEN size_bytes END AS size_bytes,
           CASE WHEN storage_key IS NOT NULL THEN sha256 END AS sha256
    FROM public.documents
    UNION ALL
    SELECT CASE WHEN expires_at IS NULL THEN 'invalid' ELSE 'export' END, result_ref, NULL, NULL
    FROM public.account_requests
    WHERE type = 'EXPORT'
      AND status = 'READY'
      AND (expires_at IS NULL OR expires_at > :'clinic_recovery_at'::timestamp)
) TO STDOUT WITH (FORMAT csv, HEADER true);

COMMIT;
