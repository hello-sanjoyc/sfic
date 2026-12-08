BEGIN;

ALTER TABLE public.conclave_settings
    DROP CONSTRAINT IF EXISTS ck_conclave_settings_scope_type,
    DROP CONSTRAINT IF EXISTS ck_conclave_settings_scope_reference,
    DROP CONSTRAINT IF EXISTS ck_conclave_settings_state_scope;

ALTER TABLE public.conclave_settings
    ADD CONSTRAINT ck_conclave_settings_scope_type
        CHECK (scope_type IN ('district', 'state', 'region')),
    ADD CONSTRAINT ck_conclave_settings_scope_reference
        CHECK (
            (scope_type = 'district' AND district_id IS NOT NULL AND state_id IS NOT NULL AND region_code IS NULL)
            OR (scope_type = 'state' AND district_id IS NULL AND state_id IS NOT NULL AND region_code IS NULL)
            OR (scope_type = 'region' AND district_id IS NULL AND state_id IS NULL AND region_code IS NOT NULL AND btrim(region_code) <> '')
        );

CREATE UNIQUE INDEX IF NOT EXISTS uq_conclave_settings_active_state
    ON public.conclave_settings (state_id)
    WHERE scope_type = 'state' AND is_active = TRUE;

ALTER TABLE public.conclave_invitation_sends
    ADD COLUMN IF NOT EXISTS state_id bigint REFERENCES public.states(id) ON DELETE RESTRICT;

ALTER TABLE public.conclave_invitation_sends
    ALTER COLUMN district_id DROP NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'ck_conclave_invitation_sends_location'
          AND conrelid = 'public.conclave_invitation_sends'::regclass
    ) THEN
        ALTER TABLE public.conclave_invitation_sends
            ADD CONSTRAINT ck_conclave_invitation_sends_location
            CHECK ((district_id IS NOT NULL AND state_id IS NULL)
                OR (district_id IS NULL AND state_id IS NOT NULL));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_conclave_invitation_sends_state_mode
    ON public.conclave_invitation_sends (state_id, delivery_mode, sent_at DESC, id DESC)
    WHERE state_id IS NOT NULL;

COMMIT;
