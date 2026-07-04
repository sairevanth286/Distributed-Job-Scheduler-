CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN
  CREATE TYPE organization_role AS ENUM ('OWNER', 'ADMIN', 'DEVELOPER', 'VIEWER');
  CREATE TYPE queue_state AS ENUM ('ACTIVE', 'PAUSED');
  CREATE TYPE job_status AS ENUM (
    'QUEUED', 'SCHEDULED', 'CLAIMED', 'RUNNING', 'COMPLETED',
    'RETRYING', 'FAILED', 'DEAD_LETTERED', 'CANCELLED'
  );
  CREATE TYPE execution_status AS ENUM ('CLAIMED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'TIMED_OUT');
  CREATE TYPE retry_strategy AS ENUM ('FIXED', 'LINEAR', 'EXPONENTIAL');
  CREATE TYPE worker_status AS ENUM ('ONLINE', 'DRAINING', 'OFFLINE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text NOT NULL,
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_unique UNIQUE (email)
);

CREATE TABLE IF NOT EXISTS organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS organization_members (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role organization_role NOT NULL DEFAULT 'DEVELOPER',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);

CREATE TABLE IF NOT EXISTS projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  slug text NOT NULL,
  description text,
  api_key_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, slug)
);

CREATE TABLE IF NOT EXISTS retry_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  strategy retry_strategy NOT NULL DEFAULT 'EXPONENTIAL',
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 100),
  initial_delay_seconds integer NOT NULL DEFAULT 5 CHECK (initial_delay_seconds >= 0),
  max_delay_seconds integer NOT NULL DEFAULT 3600 CHECK (max_delay_seconds >= initial_delay_seconds),
  backoff_multiplier numeric(6,2) NOT NULL DEFAULT 2.0 CHECK (backoff_multiplier >= 1),
  jitter boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, name)
);

CREATE TABLE IF NOT EXISTS queues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  retry_policy_id uuid REFERENCES retry_policies(id) ON DELETE SET NULL,
  name text NOT NULL,
  description text,
  state queue_state NOT NULL DEFAULT 'ACTIVE',
  priority integer NOT NULL DEFAULT 0 CHECK (priority BETWEEN -1000 AND 1000),
  concurrency_limit integer NOT NULL DEFAULT 5 CHECK (concurrency_limit BETWEEN 1 AND 10000),
  rate_limit_per_minute integer CHECK (rate_limit_per_minute IS NULL OR rate_limit_per_minute > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, name)
);

CREATE TABLE IF NOT EXISTS scheduled_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id uuid NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  name text NOT NULL,
  task_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  cron_expression text NOT NULL,
  timezone text NOT NULL DEFAULT 'UTC',
  priority integer NOT NULL DEFAULT 0,
  enabled boolean NOT NULL DEFAULT true,
  next_run_at timestamptz NOT NULL,
  last_run_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id uuid NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  scheduled_job_id uuid REFERENCES scheduled_jobs(id) ON DELETE SET NULL,
  parent_job_id uuid REFERENCES jobs(id) ON DELETE SET NULL,
  batch_id uuid,
  idempotency_key text,
  name text NOT NULL,
  task_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  status job_status NOT NULL DEFAULT 'QUEUED',
  priority integer NOT NULL DEFAULT 0 CHECK (priority BETWEEN -1000 AND 1000),
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 100),
  scheduled_for timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  failed_at timestamptz,
  worker_id uuid,
  result jsonb,
  error_code text,
  error_message text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS jobs_queue_idempotency_unique
  ON jobs(queue_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS jobs_claim_idx
  ON jobs(queue_id, priority DESC, scheduled_for, created_at)
  WHERE status IN ('QUEUED', 'SCHEDULED', 'RETRYING');
CREATE INDEX IF NOT EXISTS jobs_status_created_idx ON jobs(status, created_at DESC);
CREATE INDEX IF NOT EXISTS jobs_batch_idx ON jobs(batch_id) WHERE batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS scheduled_jobs_due_idx ON scheduled_jobs(next_run_at)
  WHERE enabled = true;

CREATE TABLE IF NOT EXISTS workers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  hostname text NOT NULL,
  process_id integer NOT NULL,
  status worker_status NOT NULL DEFAULT 'ONLINE',
  concurrency integer NOT NULL CHECK (concurrency > 0),
  active_jobs integer NOT NULL DEFAULT 0 CHECK (active_jobs >= 0),
  version text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_heartbeat_at timestamptz NOT NULL DEFAULT now(),
  stopped_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'
);

ALTER TABLE jobs
  DROP CONSTRAINT IF EXISTS jobs_worker_id_fkey,
  ADD CONSTRAINT jobs_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS worker_heartbeats (
  id bigserial PRIMARY KEY,
  worker_id uuid NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  active_jobs integer NOT NULL DEFAULT 0,
  memory_mb numeric(12,2),
  cpu_percent numeric(6,2),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS worker_heartbeats_worker_time_idx
  ON worker_heartbeats(worker_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS job_executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  worker_id uuid REFERENCES workers(id) ON DELETE SET NULL,
  attempt integer NOT NULL CHECK (attempt > 0),
  status execution_status NOT NULL DEFAULT 'CLAIMED',
  claimed_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  duration_ms integer,
  error_code text,
  error_message text,
  error_stack text,
  result jsonb,
  metrics jsonb NOT NULL DEFAULT '{}',
  UNIQUE (job_id, attempt)
);
CREATE INDEX IF NOT EXISTS job_executions_job_idx ON job_executions(job_id, attempt DESC);
CREATE INDEX IF NOT EXISTS job_executions_worker_idx ON job_executions(worker_id, claimed_at DESC);

CREATE TABLE IF NOT EXISTS job_logs (
  id bigserial PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  execution_id uuid REFERENCES job_executions(id) ON DELETE CASCADE,
  level text NOT NULL CHECK (level IN ('debug', 'info', 'warn', 'error')),
  message text NOT NULL,
  context jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_logs_job_time_idx ON job_logs(job_id, created_at);

CREATE TABLE IF NOT EXISTS job_dependencies (
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  depends_on_job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, depends_on_job_id),
  CHECK (job_id <> depends_on_job_id)
);

CREATE TABLE IF NOT EXISTS dead_letter_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL UNIQUE REFERENCES jobs(id) ON DELETE CASCADE,
  queue_id uuid NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  final_error_code text,
  final_error_message text NOT NULL,
  attempts integer NOT NULL,
  payload_snapshot jsonb NOT NULL,
  dead_lettered_at timestamptz NOT NULL DEFAULT now(),
  retried_at timestamptz,
  retried_by uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS dead_letter_queue_time_idx
  ON dead_letter_entries(queue_id, dead_lettered_at DESC);

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_updated_at ON users;
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS organizations_updated_at ON organizations;
CREATE TRIGGER organizations_updated_at BEFORE UPDATE ON organizations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS projects_updated_at ON projects;
CREATE TRIGGER projects_updated_at BEFORE UPDATE ON projects FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS queues_updated_at ON queues;
CREATE TRIGGER queues_updated_at BEFORE UPDATE ON queues FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS jobs_updated_at ON jobs;
CREATE TRIGGER jobs_updated_at BEFORE UPDATE ON jobs FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS scheduled_jobs_updated_at ON scheduled_jobs;
CREATE TRIGGER scheduled_jobs_updated_at BEFORE UPDATE ON scheduled_jobs FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Keeps heartbeat history bounded without a background extension.
CREATE OR REPLACE FUNCTION prune_worker_heartbeats() RETURNS void AS $$
  DELETE FROM worker_heartbeats WHERE recorded_at < now() - interval '7 days';
$$ LANGUAGE sql;
