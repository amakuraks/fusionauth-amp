CREATE TABLE IF NOT EXISTS registration_previews (
  id uuid PRIMARY KEY,
  operator_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  application_id uuid NOT NULL,
  operation text NOT NULL CHECK (operation IN ('register', 'update', 'unregister')),
  roles jsonb NOT NULL DEFAULT '[]'::jsonb,
  items jsonb NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'confirmed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS registration_previews_operator_idx ON registration_previews (operator_id, created_at DESC);

CREATE TABLE IF NOT EXISTS registration_jobs (
  id uuid PRIMARY KEY,
  preview_id uuid NOT NULL UNIQUE REFERENCES registration_previews(id),
  operator_id uuid NOT NULL,
  operator_email text NOT NULL,
  tenant_id uuid NOT NULL,
  application_id uuid NOT NULL,
  operation text NOT NULL CHECK (operation IN ('register', 'update', 'unregister')),
  roles jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'partial', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS registration_jobs_operator_idx ON registration_jobs (operator_id, created_at DESC);

CREATE TABLE IF NOT EXISTS registration_job_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES registration_jobs(id),
  user_id uuid NOT NULL,
  user_label text NOT NULL,
  before_roles jsonb,
  target_roles jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'succeeded', 'skipped', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  lease_until timestamptz,
  result text,
  remote_audit_error text,
  started_at timestamptz,
  completed_at timestamptz,
  UNIQUE (job_id, user_id)
);
CREATE INDEX IF NOT EXISTS registration_job_items_claim_idx ON registration_job_items (status, lease_until, id);

CREATE TABLE IF NOT EXISTS audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid NOT NULL,
  actor_email text NOT NULL,
  tenant_id uuid NOT NULL,
  application_id uuid,
  target_user_id uuid NOT NULL,
  action text NOT NULL,
  outcome text NOT NULL,
  job_id uuid REFERENCES registration_jobs(id),
  job_item_id bigint REFERENCES registration_job_items(id),
  before_roles jsonb,
  after_roles jsonb,
  detail text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_events_target_idx ON audit_events (tenant_id, target_user_id, created_at DESC);
