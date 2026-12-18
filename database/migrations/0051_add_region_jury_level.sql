BEGIN;

-- Region juries belong to the Eastern Region rather than a single state.
ALTER TABLE public.jury_profiles
    ALTER COLUMN state_id DROP NOT NULL;

ALTER TABLE public.jury_profiles
    DROP CONSTRAINT IF EXISTS jury_profiles_scope_check,
    DROP CONSTRAINT IF EXISTS jury_profiles_district_scope;

ALTER TABLE public.jury_profiles
    ADD CONSTRAINT jury_profiles_scope_check
        CHECK (scope IN ('District', 'State', 'Region')),
    ADD CONSTRAINT jury_profiles_district_scope
        CHECK (
            (scope = 'District' AND state_id IS NOT NULL AND district_id IS NOT NULL)
            OR (scope = 'State' AND state_id IS NOT NULL AND district_id IS NULL)
            OR (scope = 'Region' AND state_id IS NULL AND district_id IS NULL)
        );

COMMIT;
