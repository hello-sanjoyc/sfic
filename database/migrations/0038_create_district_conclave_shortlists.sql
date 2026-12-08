BEGIN;

CREATE TABLE IF NOT EXISTS public.conclave_district_shortlists (
    district_id bigint PRIMARY KEY REFERENCES public.districts(id) ON DELETE RESTRICT,
    application_numbers text[] NOT NULL,
    confirmed_at timestamp with time zone NOT NULL DEFAULT now(),
    confirmed_by_user_id bigint REFERENCES public.users(id) ON DELETE SET NULL,
    CONSTRAINT ck_conclave_district_shortlist_size
        CHECK (cardinality(application_numbers) BETWEEN 1 AND 40)
);

COMMIT;
