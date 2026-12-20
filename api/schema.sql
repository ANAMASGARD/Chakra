-- Apply once to the app database. This namespace is independent of the web health probe.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE SCHEMA IF NOT EXISTS chakra;
SET LOCAL search_path = chakra, public;

CREATE TABLE IF NOT EXISTS interviews (
  id uuid PRIMARY KEY, owner_id text NOT NULL, role text NOT NULL,
  mode text NOT NULL CHECK(mode IN ('general','personalized')),
  duration integer NOT NULL, context text NOT NULL, rubric text NOT NULL,
  template text NOT NULL, pinned boolean NOT NULL DEFAULT false,
  status text NOT NULL CHECK(status IN ('Draft','Active','Paused','Archived')),
  token uuid UNIQUE DEFAULT gen_random_uuid(),
  revision integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now(),
  purge_at timestamptz, purged_at timestamptz
);
CREATE INDEX IF NOT EXISTS owned_interviews ON interviews(owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  interview_id uuid NOT NULL REFERENCES interviews ON DELETE CASCADE,
  name text NOT NULL, email text NOT NULL, linkedin text, github text,
  token uuid UNIQUE DEFAULT gen_random_uuid(), authorized_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), verified_at timestamptz,
  UNIQUE (interview_id,email)
);
CREATE TABLE IF NOT EXISTS uploads (
  id uuid PRIMARY KEY, owner_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  claimed boolean NOT NULL DEFAULT false
);
-- One durable job per source. A replacement gets a new ID so stale workers cannot publish.
CREATE TABLE IF NOT EXISTS sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES candidates ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('resume','profile','github')),
  upload_id uuid UNIQUE REFERENCES uploads, url text,
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','running','ready','failed')),
  attempts int NOT NULL DEFAULT 0, available_at timestamptz NOT NULL DEFAULT now(),
  lease uuid, error text, UNIQUE(candidate_id,kind)
);
-- Upgrade existing jobs in place. Never expand access under the old disclosure.
ALTER TABLE sources ADD COLUMN IF NOT EXISTS authorization_version smallint NOT NULL DEFAULT 1;
-- One queue gate shared by the API and standalone workers. No candidate data.
CREATE TABLE IF NOT EXISTS github_quota (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  retry_at timestamptz NOT NULL DEFAULT '-infinity'
);
INSERT INTO github_quota DEFAULT VALUES ON CONFLICT DO NOTHING;
CREATE INDEX IF NOT EXISTS active_github_jobs ON sources(available_at)
  WHERE kind='github' AND state='running';
CREATE INDEX IF NOT EXISTS due_sources ON sources(available_at) WHERE state IN ('pending','running');
CREATE TABLE IF NOT EXISTS passages (
  source_id uuid NOT NULL REFERENCES sources ON DELETE CASCADE,
  position int NOT NULL, provenance text NOT NULL, content text NOT NULL,
  model text NOT NULL, embedding vector(1536) NOT NULL,
  PRIMARY KEY(source_id,position)
);
CREATE TABLE IF NOT EXISTS challenges (
  id uuid PRIMARY KEY, token uuid NOT NULL, recipient text NOT NULL, name text NOT NULL,
  digest text NOT NULL, tries int NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(),
  consumed boolean NOT NULL DEFAULT false, ip_digest text NOT NULL
);
CREATE INDEX IF NOT EXISTS challenge_time ON challenges(created_at);
CREATE INDEX IF NOT EXISTS challenge_target ON challenges(recipient,created_at);
CREATE TABLE IF NOT EXISTS registrations (
  digest text PRIMARY KEY, candidate_id uuid NOT NULL REFERENCES candidates ON DELETE CASCADE,
  token uuid NOT NULL, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS requests (
  owner_id text NOT NULL, request_id uuid NOT NULL, fingerprint text NOT NULL,
  interview_id uuid NOT NULL REFERENCES interviews ON DELETE CASCADE, PRIMARY KEY(owner_id, request_id)
);
CREATE TABLE IF NOT EXISTS mail_events (bucket text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS mail_window ON mail_events(bucket,created_at);
