BEGIN;

-- The same send history can hold test and actual participant invitations.
-- Existing rows are test sends. A real send records delivery per application.
ALTER TABLE public.conclave_invitation_sends
    ADD COLUMN IF NOT EXISTS delivery_mode character varying(12) NOT NULL DEFAULT 'test',
    ADD COLUMN IF NOT EXISTS message_body text;

ALTER TABLE public.conclave_invitation_sends
    ALTER COLUMN test_recipient DROP NOT NULL;

ALTER TABLE public.conclave_invitation_send_applications
    ADD COLUMN IF NOT EXISTS recipient_email character varying(255),
    ADD COLUMN IF NOT EXISTS delivery_status character varying(20) NOT NULL DEFAULT 'selected',
    ADD COLUMN IF NOT EXISTS delivered_at timestamp with time zone,
    ADD COLUMN IF NOT EXISTS delivery_error text;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_conclave_invitation_sends_mode') THEN
        ALTER TABLE public.conclave_invitation_sends
            ADD CONSTRAINT ck_conclave_invitation_sends_mode
            CHECK (
                (delivery_mode = 'test' AND test_recipient IS NOT NULL)
                OR
                (delivery_mode = 'real' AND test_recipient IS NULL AND NULLIF(btrim(message_body), '') IS NOT NULL)
            );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_conclave_invitation_application_delivery') THEN
        ALTER TABLE public.conclave_invitation_send_applications
            ADD CONSTRAINT ck_conclave_invitation_application_delivery
            CHECK (
                delivery_status IN ('selected', 'pending', 'sent', 'failed')
                AND (delivery_status <> 'sent' OR (recipient_email IS NOT NULL AND delivered_at IS NOT NULL))
                AND (delivery_status NOT IN ('pending', 'failed') OR recipient_email IS NOT NULL)
            );
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_conclave_invitation_sends_district_mode
    ON public.conclave_invitation_sends (district_id, delivery_mode, sent_at DESC, id DESC);

COMMIT;
