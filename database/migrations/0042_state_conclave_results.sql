BEGIN;

ALTER TABLE public.conclave_shortlisted_candidates
    ADD COLUMN IF NOT EXISTS state_conclave_rank integer;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'ck_conclave_state_result_score_50'
          AND conrelid = 'public.conclave_shortlisted_candidates'::regclass
    ) THEN
        ALTER TABLE public.conclave_shortlisted_candidates
            ADD CONSTRAINT ck_conclave_state_result_score_50
            CHECK (state_conclave_score IS NULL OR state_conclave_score BETWEEN 0 AND 50);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'ck_conclave_state_result_rank'
          AND conrelid = 'public.conclave_shortlisted_candidates'::regclass
    ) THEN
        ALTER TABLE public.conclave_shortlisted_candidates
            ADD CONSTRAINT ck_conclave_state_result_rank
            CHECK (state_conclave_rank IS NULL OR state_conclave_rank > 0);
    END IF;
END $$;

ALTER TABLE public.conclave_shortlisted_candidates
    DROP CONSTRAINT IF EXISTS ck_conclave_region_selection_ranked;
ALTER TABLE public.conclave_shortlisted_candidates
    ADD CONSTRAINT ck_conclave_region_selection_ranked
    CHECK (region_shortlisted_at IS NULL OR
        (scope_type = 'district' AND district_conclave_rank IS NOT NULL) OR
        (scope_type = 'state' AND state_conclave_rank IS NOT NULL));

CREATE INDEX IF NOT EXISTS idx_conclave_state_result_rank
    ON public.conclave_shortlisted_candidates (state_id, state_conclave_rank)
    WHERE scope_type = 'state' AND state_conclave_rank IS NOT NULL;

COMMIT;
