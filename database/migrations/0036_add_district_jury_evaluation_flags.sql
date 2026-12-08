BEGIN;

-- District screening is opt-in for each state. State juries evaluate directly
-- when the setting is false or inactive.
INSERT INTO public.app_settings (setting_key, setting_value, setting_type, description)
VALUES
    ('JURY_DISTRICT_EVALUATION_WB', 'false', 'boolean', 'Enable district level jury evaluation in West Bengal.'),
    ('JURY_DISTRICT_EVALUATION_BI', 'false', 'boolean', 'Enable district level jury evaluation in Bihar.'),
    ('JURY_DISTRICT_EVALUATION_JH', 'false', 'boolean', 'Enable district level jury evaluation in Jharkhand.')
ON CONFLICT (setting_key) DO NOTHING;

COMMIT;
