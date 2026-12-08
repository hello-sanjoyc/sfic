BEGIN;

ALTER TABLE public.conclave_shortlisted_candidates
    DROP CONSTRAINT IF EXISTS ck_conclave_regional_result_score_50,
    DROP CONSTRAINT IF EXISTS ck_conclave_shortlisted_candidate_scores;

ALTER TABLE public.conclave_shortlisted_candidates
    ADD CONSTRAINT ck_conclave_shortlisted_candidate_scores CHECK (
        (district_screening_score IS NULL OR district_screening_score BETWEEN 0 AND 100) AND
        (state_screening_score IS NULL OR state_screening_score BETWEEN 0 AND 100) AND
        (district_conclave_score IS NULL OR district_conclave_score BETWEEN 0 AND 100) AND
        (state_conclave_score IS NULL OR state_conclave_score BETWEEN 0 AND 100) AND
        (regional_conclave_score IS NULL OR regional_conclave_score BETWEEN 0 AND 999.99)
    );

COMMIT;
