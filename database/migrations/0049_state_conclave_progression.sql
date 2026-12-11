BEGIN;

-- Preserve the existing routes when the independent State Conclave switch is introduced.
INSERT INTO public.app_settings (setting_key, setting_value, setting_type, description)
SELECT 'JURY_STATE_EVALUATION_' || seed.code,
       CASE WHEN district.is_active AND LOWER(TRIM(district.setting_value)) = 'true' THEN 'false' ELSE 'true' END,
       'boolean', 'Enable the ' || seed.name || ' State Conclave.'
FROM (VALUES ('BI', 'Bihar'), ('JH', 'Jharkhand'), ('WB', 'West Bengal')) AS seed(code, name)
LEFT JOIN public.app_settings district
  ON district.setting_key = 'JURY_DISTRICT_EVALUATION_' || seed.code
WHERE TRUE
ON CONFLICT (setting_key) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM (VALUES ('BI'), ('JH'), ('WB')) AS seed(code)
        LEFT JOIN public.app_settings state_flag ON state_flag.setting_key = 'JURY_STATE_EVALUATION_' || seed.code
        WHERE state_flag.setting_key IS NULL OR state_flag.is_active <> TRUE
           OR state_flag.setting_type <> 'boolean'
           OR LOWER(TRIM(state_flag.setting_value)) NOT IN ('true', 'false')
    ) THEN
        RAISE EXCEPTION 'State Conclave flags must be active boolean settings';
    END IF;
    IF EXISTS (
        SELECT 1 FROM (VALUES ('BI'), ('JH'), ('WB')) AS seed(code)
        LEFT JOIN public.app_settings district ON district.setting_key = 'JURY_DISTRICT_EVALUATION_' || seed.code
        LEFT JOIN public.app_settings state_flag ON state_flag.setting_key = 'JURY_STATE_EVALUATION_' || seed.code
        WHERE NOT (COALESCE(district.is_active, FALSE) AND LOWER(TRIM(district.setting_value)) = 'true')
          AND NOT (COALESCE(state_flag.is_active, FALSE) AND LOWER(TRIM(state_flag.setting_value)) = 'true')
    ) THEN
        RAISE EXCEPTION 'Each state must have a District or State Conclave enabled before applying this migration';
    END IF;
END $$;

ALTER TABLE public.conclave_shortlisted_candidates
    ADD COLUMN IF NOT EXISTS source_round varchar(10),
    ADD COLUMN IF NOT EXISTS source_score numeric(5,2),
    ADD COLUMN IF NOT EXISTS state_shortlisted_at timestamptz,
    ADD COLUMN IF NOT EXISTS state_shortlisted_by_user_id bigint REFERENCES public.users(id) ON DELETE SET NULL;

UPDATE public.conclave_shortlisted_candidates
SET source_round = 'screening',
    source_score = CASE WHEN scope_type = 'district' THEN district_screening_score ELSE state_screening_score END
WHERE source_round IS NULL;

ALTER TABLE public.conclave_shortlisted_candidates
    ALTER COLUMN source_round SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_conclave_shortlist_source_round'
                   AND conrelid = 'public.conclave_shortlisted_candidates'::regclass) THEN
        ALTER TABLE public.conclave_shortlisted_candidates ADD CONSTRAINT ck_conclave_shortlist_source_round
            CHECK ((scope_type = 'district' AND source_round = 'screening') OR
                   (scope_type = 'state' AND source_round IN ('screening', 'district')));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_conclave_shortlist_source_score'
                   AND conrelid = 'public.conclave_shortlisted_candidates'::regclass) THEN
        ALTER TABLE public.conclave_shortlisted_candidates ADD CONSTRAINT ck_conclave_shortlist_source_score
            CHECK (source_score IS NULL OR source_score BETWEEN 0 AND 100);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_conclave_state_selection_ranked'
                   AND conrelid = 'public.conclave_shortlisted_candidates'::regclass) THEN
        ALTER TABLE public.conclave_shortlisted_candidates ADD CONSTRAINT ck_conclave_state_selection_ranked
            CHECK (state_shortlisted_at IS NULL OR
                   (scope_type = 'district' AND district_conclave_rank IS NOT NULL));
    END IF;
END $$;

-- A participant has one effective Region result even if both Conclaves take place.
CREATE UNIQUE INDEX IF NOT EXISTS uq_conclave_one_region_selection
    ON public.conclave_shortlisted_candidates (application_id)
    WHERE region_shortlisted_at IS NOT NULL;

COMMIT;
