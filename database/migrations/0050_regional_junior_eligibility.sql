BEGIN;

-- Keep existing Junior Regional progress visible when upgrading an older database.
INSERT INTO public.app_settings (setting_key, setting_value, setting_type, description, is_active)
SELECT 'IS_JUNIOR_ALLOWED_FOR_REGIONAL_CONCLAVE',
       CASE WHEN EXISTS (
           SELECT 1 FROM public.conclave_shortlisted_candidates candidate
           JOIN public.participant_applications application ON application.id = candidate.application_id
           JOIN public.participant_categories category ON category.id = application.participant_category_id
           WHERE UPPER(TRIM(category.code)) = 'JUNIOR'
             AND (candidate.region_shortlisted_at IS NOT NULL
               OR candidate.regional_conclave_score IS NOT NULL
               OR candidate.regional_conclave_rank IS NOT NULL)
       ) OR EXISTS (
           SELECT 1 FROM public.conclave_invitation_sends sends
           JOIN public.conclave_invitation_send_applications recipient ON recipient.send_id = sends.id
           JOIN public.participant_applications application ON application.application_number = recipient.application_number
           JOIN public.participant_categories category ON category.id = application.participant_category_id
           WHERE sends.region_code IS NOT NULL AND UPPER(TRIM(category.code)) = 'JUNIOR'
       ) THEN 'true' ELSE 'false' END,
       'boolean', 'Allow Junior participants to be shortlisted for the Regional Conclave.', TRUE
ON CONFLICT (setting_key) DO NOTHING;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.app_settings
        WHERE setting_key = 'IS_JUNIOR_ALLOWED_FOR_REGIONAL_CONCLAVE'
          AND setting_type = 'boolean' AND is_active = TRUE
          AND LOWER(TRIM(setting_value)) IN ('true', 'false')
    ) THEN
        RAISE EXCEPTION 'Regional Conclave Junior eligibility must be an active boolean setting';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.app_settings
        WHERE setting_key = 'IS_JUNIOR_ALLOWED_FOR_REGIONAL_CONCLAVE'
          AND LOWER(TRIM(setting_value)) = 'false'
    ) AND (EXISTS (
        SELECT 1 FROM public.conclave_shortlisted_candidates candidate
        JOIN public.participant_applications application ON application.id = candidate.application_id
        JOIN public.participant_categories category ON category.id = application.participant_category_id
        WHERE UPPER(TRIM(category.code)) = 'JUNIOR'
          AND (candidate.region_shortlisted_at IS NOT NULL
            OR candidate.regional_conclave_score IS NOT NULL
            OR candidate.regional_conclave_rank IS NOT NULL)
    ) OR EXISTS (
        SELECT 1 FROM public.conclave_invitation_sends sends
        JOIN public.conclave_invitation_send_applications recipient ON recipient.send_id = sends.id
        JOIN public.participant_applications application ON application.application_number = recipient.application_number
        JOIN public.participant_categories category ON category.id = application.participant_category_id
        WHERE sends.region_code IS NOT NULL AND UPPER(TRIM(category.code)) = 'JUNIOR'
    )) THEN
        RAISE EXCEPTION 'Existing Junior Regional selections or invitations require reconciliation before disabling Junior participation';
    END IF;
END $$;

COMMIT;
