BEGIN;

ALTER TABLE public.conclave_settings
    DROP CONSTRAINT IF EXISTS ck_conclave_settings_jury_deadline;

ALTER TABLE public.conclave_settings
    ADD CONSTRAINT ck_conclave_settings_jury_deadline
    CHECK (
        (jury_evaluation_deadline AT TIME ZONE 'Asia/Kolkata')::date <= conclave_date - 3
    );

COMMIT;
