BEGIN;

ALTER TABLE public.conclave_invitation_sends
    ADD COLUMN IF NOT EXISTS region_code character varying(80);

ALTER TABLE public.conclave_invitation_sends
    DROP CONSTRAINT IF EXISTS ck_conclave_invitation_sends_location;

ALTER TABLE public.conclave_invitation_sends
    ADD CONSTRAINT ck_conclave_invitation_sends_location CHECK (
        (district_id IS NOT NULL AND state_id IS NULL AND region_code IS NULL) OR
        (district_id IS NULL AND state_id IS NOT NULL AND region_code IS NULL) OR
        (district_id IS NULL AND state_id IS NULL AND NULLIF(btrim(region_code), '') IS NOT NULL)
    );

ALTER TABLE public.conclave_invitation_send_applications
    ADD COLUMN IF NOT EXISTS delivery_key character varying(64);

CREATE UNIQUE INDEX IF NOT EXISTS uq_conclave_invitation_delivery_key
    ON public.conclave_invitation_send_applications (delivery_key)
    WHERE delivery_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_conclave_invitation_sends_region
    ON public.conclave_invitation_sends (region_code, sent_at DESC, id DESC)
    WHERE region_code IS NOT NULL;

COMMIT;
