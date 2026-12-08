BEGIN;

ALTER TABLE public.conclave_settings
    ADD COLUMN IF NOT EXISTS state_id bigint;

-- Existing district configurations inherit the state of their district.
UPDATE public.conclave_settings AS cs
SET state_id = d.state_id
FROM public.districts AS d
WHERE cs.scope_type = 'district'
  AND cs.district_id = d.id
  AND cs.state_id IS DISTINCT FROM d.state_id;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'fk_conclave_settings_state'
          AND conrelid = 'public.conclave_settings'::regclass
    ) THEN
        ALTER TABLE public.conclave_settings
            ADD CONSTRAINT fk_conclave_settings_state
            FOREIGN KEY (state_id)
            REFERENCES public.states(id)
            ON UPDATE CASCADE
            ON DELETE RESTRICT;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'ck_conclave_settings_state_scope'
          AND conrelid = 'public.conclave_settings'::regclass
    ) THEN
        ALTER TABLE public.conclave_settings
            ADD CONSTRAINT ck_conclave_settings_state_scope
            CHECK (
                (scope_type = 'district' AND state_id IS NOT NULL)
                OR (scope_type = 'region' AND state_id IS NULL)
            );
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_conclave_settings_state_district
    ON public.conclave_settings (state_id, district_id)
    WHERE scope_type = 'district';

COMMIT;
