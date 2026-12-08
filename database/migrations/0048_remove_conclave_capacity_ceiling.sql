BEGIN;

ALTER TABLE public.conclave_settings
    DROP CONSTRAINT IF EXISTS ck_conclave_settings_capacity;

ALTER TABLE public.conclave_settings
    ALTER COLUMN capacity TYPE bigint USING capacity::bigint;

ALTER TABLE public.conclave_settings
    ADD CONSTRAINT ck_conclave_settings_capacity CHECK (capacity > 0);

COMMIT;
