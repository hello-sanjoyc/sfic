# Migrations

This folder contains incremental schema and seed changes made after the
baseline schema (`../schema/schema.sql`). Apply these migrations in numeric
order when upgrading an existing database.

## Conventions

- Name files `NNNN_short_description.sql`, zero-padded, sequential
  (e.g. `0001_add_participant_phone_verified.sql`).
- Each migration should be idempotent where practical (`IF NOT EXISTS`,
  `ON CONFLICT DO NOTHING`) and wrapped in `BEGIN; ... COMMIT;`.
- Apply migrations in order, once, against production. Keep a record of
  which migrations have been applied (e.g. a `schema_migrations` table, or
  your deployment tooling's own tracking) once this folder is in active use.
- Never edit a migration that has already been applied to production -
  write a new one instead.

## State Conclave rollout (0049)

Apply `0049_state_conclave_progression.sql` before deploying the API and web changes.
The migration initializes each State Conclave flag to the opposite of its
effective District flag, preserving the current District-only or State-only
route. It backfills existing shortlist rows as originating from Screening;
it does not delete shortlist or invitation history. The new unique Region
selection index deliberately stops the migration if an application has two
active Region selections. Reconcile such rows and their invitation history
explicitly before rerunning the migration.

After deployment, check each state's flags and existing Region roster before
enabling both Conclaves. The Settings API allows the State round to be enabled
after District selections and invitations, but blocks it after Region progress.
District flag changes are also blocked
after Screening Round jury evaluations begin, because that flag selects the
screening route. State flag changes do not alter screening jury assignments.
An existing District-to-Region selection must be reviewed and reconciled
before the State round is enabled; do not silently turn it into a State invitation.

## Regional Junior eligibility (0050)

Apply `0050_regional_junior_eligibility.sql` before deploying the Regional
eligibility change. It adds the active boolean
`IS_JUNIOR_ALLOWED_FOR_REGIONAL_CONCLAVE` setting. New databases start with
`false`; databases with Junior Regional selections or invitation history start
with `true` so those participants remain visible. An existing `false` setting
with Junior Regional progress stops the migration for explicit reconciliation.

## Region jury profiles (0051)

Apply `0051_add_region_jury_level.sql` before deploying the API change. Region
jury profiles have no state or district assignment and cover the Eastern Region.
This level supports profile assignment and invitations; Region jury evaluations
are not enabled.

## Jury category limit (0052)

Apply `0052_clarify_district_jury_category_limit.sql` to update the setting
description. `JURY_MAX_CHALLENGE_CATEGORY` limits District jury profiles only;
State and Region jury profiles can be assigned every challenge category.
