BEGIN;

ALTER TABLE public.conclave_settings
    DROP CONSTRAINT IF EXISTS ck_conclave_settings_capacity;

ALTER TABLE public.conclave_settings
    ADD CONSTRAINT ck_conclave_settings_capacity
    CHECK (
        (scope_type = 'region' AND capacity BETWEEN 1 AND 32767)
        OR (scope_type IN ('district', 'state') AND capacity BETWEEN 1 AND 40)
    );

COMMIT;
