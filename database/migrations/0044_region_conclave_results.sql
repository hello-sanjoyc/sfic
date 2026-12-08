BEGIN;

UPDATE public.conclave_settings
SET jury_evaluation_deadline = NULL
WHERE scope_type = 'region';

ALTER TABLE public.conclave_settings
    ALTER COLUMN jury_evaluation_deadline DROP NOT NULL,
    DROP CONSTRAINT IF EXISTS ck_conclave_settings_jury_deadline;

ALTER TABLE public.conclave_settings
    ADD CONSTRAINT ck_conclave_settings_jury_deadline
    CHECK (
        (scope_type = 'region' AND jury_evaluation_deadline IS NULL)
        OR (scope_type IN ('district', 'state') AND jury_evaluation_deadline IS NOT NULL
            AND (jury_evaluation_deadline AT TIME ZONE 'Asia/Kolkata')::date <= conclave_date - 3)
    );

ALTER TABLE public.conclave_shortlisted_candidates
    ADD COLUMN IF NOT EXISTS regional_conclave_rank integer;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_conclave_regional_result_score_50'
                   AND conrelid = 'public.conclave_shortlisted_candidates'::regclass) THEN
        ALTER TABLE public.conclave_shortlisted_candidates
            ADD CONSTRAINT ck_conclave_regional_result_score_50
            CHECK (regional_conclave_score IS NULL OR regional_conclave_score BETWEEN 0 AND 50);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_conclave_regional_result_rank'
                   AND conrelid = 'public.conclave_shortlisted_candidates'::regclass) THEN
        ALTER TABLE public.conclave_shortlisted_candidates
            ADD CONSTRAINT ck_conclave_regional_result_rank
            CHECK (regional_conclave_rank IS NULL OR regional_conclave_rank > 0);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_conclave_regional_result_rank
    ON public.conclave_shortlisted_candidates (regional_conclave_rank)
    WHERE region_shortlisted_at IS NOT NULL AND regional_conclave_rank IS NOT NULL;

COMMIT;
