BEGIN;

DO $$
BEGIN
    IF to_regclass('public.conclave_district_shortlists') IS NOT NULL THEN
        EXECUTE 'LOCK TABLE public.conclave_district_shortlists IN ACCESS EXCLUSIVE MODE';

        IF EXISTS (
            SELECT 1
            FROM public.conclave_district_shortlists old
            CROSS JOIN LATERAL unnest(old.application_numbers) AS selected(application_number)
            LEFT JOIN public.participant_applications pa
              ON pa.application_number = selected.application_number
             AND pa.district_id = old.district_id
            LEFT JOIN public.conclave_shortlisted_candidates current_selection
              ON current_selection.application_id = pa.id
             AND current_selection.scope_type = 'district'
             AND current_selection.district_id = old.district_id
            WHERE current_selection.id IS NULL
        ) THEN
            RAISE EXCEPTION 'The legacy District shortlist has candidates missing from the shared table';
        END IF;
    END IF;
END $$;

DROP TABLE IF EXISTS public.conclave_district_shortlists;

COMMIT;
