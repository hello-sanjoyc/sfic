BEGIN;

INSERT INTO public.app_settings (setting_key, setting_value, setting_type, description)
VALUES ('SEND_INVITATION_CONCLAVE_EMAIL', 'false', 'boolean',
        'Send Conclave invitations to shortlisted participants when true; send only to the test recipient when false.')
ON CONFLICT (setting_key) DO NOTHING;

COMMIT;
