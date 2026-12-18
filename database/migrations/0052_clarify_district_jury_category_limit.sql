BEGIN;

UPDATE public.app_settings
SET description = 'Maximum number of challenge categories a District jury member can be assigned.'
WHERE setting_key = 'JURY_MAX_CHALLENGE_CATEGORY'
  AND description = 'Maximum number of challenge categories a jury member can be assigned.';

COMMIT;
