BEGIN;

ALTER TABLE public.conclave_settings
    ADD CONSTRAINT ck_conclave_settings_contact_number
        CHECK (contact_number ~ '^[0-9]{10}$'),
    ADD CONSTRAINT ck_conclave_settings_jury_deadline
        CHECK (
            (jury_evaluation_deadline AT TIME ZONE 'Asia/Kolkata')::date = conclave_date - 3
        );

COMMIT;
