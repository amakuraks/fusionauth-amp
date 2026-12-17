-- Stage 4: user lifecycle (deactivate, permanent delete) and Excel import jobs share the job tables.
-- Every statement is idempotent because db:migrate reruns all migration files.
ALTER TABLE registration_previews ALTER COLUMN application_id DROP NOT NULL;
ALTER TABLE registration_previews DROP CONSTRAINT IF EXISTS registration_previews_operation_check;
ALTER TABLE registration_previews ADD CONSTRAINT registration_previews_operation_check
  CHECK (operation IN ('register', 'update', 'unregister', 'deactivate', 'delete', 'import'));

ALTER TABLE registration_jobs ALTER COLUMN application_id DROP NOT NULL;
ALTER TABLE registration_jobs DROP CONSTRAINT IF EXISTS registration_jobs_operation_check;
ALTER TABLE registration_jobs ADD CONSTRAINT registration_jobs_operation_check
  CHECK (operation IN ('register', 'update', 'unregister', 'deactivate', 'delete', 'import'));

-- Import rows have no user until the worker creates one.
ALTER TABLE registration_job_items ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE registration_job_items ADD COLUMN IF NOT EXISTS row_number integer;
ALTER TABLE registration_job_items ADD COLUMN IF NOT EXISTS input jsonb;

ALTER TABLE audit_events ALTER COLUMN target_user_id DROP NOT NULL;
