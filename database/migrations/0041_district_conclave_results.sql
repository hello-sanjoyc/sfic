BEGIN;

ALTER TABLE public.conclave_shortlisted_candidates
    ADD COLUMN IF NOT EXISTS district_conclave_rank integer,
    ADD COLUMN IF NOT EXISTS region_shortlisted_at timestamp with time zone,
    ADD COLUMN IF NOT EXISTS region_shortlisted_by_user_id bigint REFERENCES public.users(id) ON DELETE SET NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'ck_conclave_district_result_score_50'
          AND conrelid = 'public.conclave_shortlisted_candidates'::regclass
    ) THEN
        ALTER TABLE public.conclave_shortlisted_candidates
            ADD CONSTRAINT ck_conclave_district_result_score_50
            CHECK (district_conclave_score IS NULL OR district_conclave_score BETWEEN 0 AND 50);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'ck_conclave_district_result_rank'
          AND conrelid = 'public.conclave_shortlisted_candidates'::regclass
    ) THEN
        ALTER TABLE public.conclave_shortlisted_candidates
            ADD CONSTRAINT ck_conclave_district_result_rank
            CHECK (district_conclave_rank IS NULL OR district_conclave_rank > 0);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'ck_conclave_region_selection_ranked'
          AND conrelid = 'public.conclave_shortlisted_candidates'::regclass
    ) THEN
        ALTER TABLE public.conclave_shortlisted_candidates
            ADD CONSTRAINT ck_conclave_region_selection_ranked
            CHECK (region_shortlisted_at IS NULL OR (scope_type = 'district' AND district_conclave_rank IS NOT NULL));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_conclave_district_result_rank
    ON public.conclave_shortlisted_candidates (district_id, district_conclave_rank)
    WHERE scope_type = 'district' AND district_conclave_rank IS NOT NULL;

COMMIT;
