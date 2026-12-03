import { Pool } from 'pg';
import { config } from './config';

export const pool = new Pool({ connectionString: config.databaseUrl, max: 10 });

export async function q<T = any>(text: string, params: any[] = []): Promise<T[]> {
  const r = await pool.query(text, params);
  return r.rows as T[];
}
export async function q1<T = any>(text: string, params: any[] = []): Promise<T | undefined> {
  return (await q<T>(text, params))[0];
}

const SCHEMA = `
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS org_policy (
  id int PRIMARY KEY DEFAULT 1,
  version int NOT NULL DEFAULT 1,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Mirror of the ERP vendor master (Odoo res.partner) used for matching
CREATE TABLE IF NOT EXISTS vendors_cache (
  id serial PRIMARY KEY,
  odoo_id int UNIQUE,
  name text NOT NULL,
  name_norm text NOT NULL,
  country text,
  tax_id text,
  pan text,
  company_no text,
  address text,
  phone_hash text,
  email_domain text,
  embedding vector(384),
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendors_name_trgm ON vendors_cache USING gin (name_norm gin_trgm_ops);

-- Bank accounts per vendor, stored only as keyed hashes (privacy-preserving linkage)
CREATE TABLE IF NOT EXISTS vendor_banks (
  id serial PRIMARY KEY,
  vendor_id int REFERENCES vendors_cache(id) ON DELETE CASCADE,
  bank_hash text NOT NULL,
  last4 text,
  holder_norm text,
  added_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_banks_hash ON vendor_banks(bank_hash);

CREATE TABLE IF NOT EXISTS submissions (
  id serial PRIMARY KEY,
  kind text NOT NULL DEFAULT 'new',            -- new | bank_change
  scenario text,
  form jsonb NOT NULL,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS documents (
  id serial PRIMARY KEY,
  submission_id int REFERENCES submissions(id) ON DELETE CASCADE,
  filename text NOT NULL,
  path text NOT NULL,
  sha256 text NOT NULL,
  declared_type text
);

CREATE TABLE IF NOT EXISTS runs (
  id serial PRIMARY KEY,
  submission_id int REFERENCES submissions(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'running',      -- running | approved | pending_vendor | pending_review | rejected | error
  decision jsonb,
  cost_usd numeric(12,6) NOT NULL DEFAULT 0,
  llm_calls int NOT NULL DEFAULT 0,
  tier_counts jsonb NOT NULL DEFAULT '{}',
  started_at timestamptz DEFAULT now(),
  finished_at timestamptz
);

CREATE TABLE IF NOT EXISTS run_steps (
  id serial PRIMARY KEY,
  run_id int REFERENCES runs(id) ON DELETE CASCADE,
  seq int NOT NULL,
  node text NOT NULL,
  status text NOT NULL,                        -- running | done | skipped | error
  tier text,                                   -- rule | match | local-ai | llm | agent | human
  summary text,
  detail jsonb,
  duration_ms int,
  cost_usd numeric(12,6) DEFAULT 0,
  at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS run_steps_run ON run_steps(run_id, seq);

CREATE TABLE IF NOT EXISTS flags (
  id serial PRIMARY KEY,
  run_id int REFERENCES runs(id) ON DELETE CASCADE,
  code text NOT NULL,
  severity text NOT NULL,                      -- info | warn | high | critical
  owner text NOT NULL,                         -- vendor | reviewer
  message text NOT NULL,
  evidence jsonb,
  decided_by text,
  dismissed boolean DEFAULT false
);

CREATE TABLE IF NOT EXISTS field_candidates (
  id serial PRIMARY KEY,
  run_id int REFERENCES runs(id) ON DELETE CASCADE,
  field text NOT NULL,
  value_display text,
  source text NOT NULL,
  method text NOT NULL,
  confidence real,
  chosen boolean DEFAULT false
);

CREATE TABLE IF NOT EXISTS findings (
  id serial PRIMARY KEY,
  run_id int REFERENCES runs(id) ON DELETE CASCADE,
  kind text NOT NULL,
  severity text NOT NULL,
  summary text NOT NULL,
  url text,
  entity_confidence real,
  dismissed_reason text
);

CREATE TABLE IF NOT EXISTS messages (
  id serial PRIMARY KEY,
  run_id int REFERENCES runs(id) ON DELETE CASCADE,
  to_vendor text,
  subject text,
  body text,
  drafted_by text
);

CREATE TABLE IF NOT EXISTS feedback (
  id serial PRIMARY KEY,
  run_id int REFERENCES runs(id) ON DELETE CASCADE,
  action text NOT NULL,                        -- override | dismiss_flag | edit_message
  from_status text,
  to_status text,
  flag_code text,
  reason text,
  at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS llm_calls (
  id serial PRIMARY KEY,
  run_id int,
  role text,
  task text,
  provider text,
  model text,
  input_hash text,
  payload text,              -- exactly what left the system (sanitised)
  output text,
  cache_hit boolean DEFAULT false,
  tokens_in int DEFAULT 0,
  tokens_out int DEFAULT 0,
  cost_usd numeric(12,6) DEFAULT 0,
  latency_ms int,
  at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS llm_cache (
  key text PRIMARY KEY,
  output text NOT NULL,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS redaction_vault (
  run_id int,
  token text,
  kind text,
  ciphertext text NOT NULL,
  PRIMARY KEY (run_id, token)
);

CREATE TABLE IF NOT EXISTS intents (
  id serial PRIMARY KEY,
  run_id int,
  idem_key text UNIQUE NOT NULL,
  action text NOT NULL,
  status text NOT NULL DEFAULT 'pending',      -- pending | done | unknown
  result jsonb,
  at timestamptz DEFAULT now()
);

-- ───────── v2: product layer ─────────
CREATE TABLE IF NOT EXISTS workspace (
  id int PRIMARY KEY DEFAULT 1,
  name text NOT NULL,
  intake_token text NOT NULL,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY,
  email text UNIQUE NOT NULL,
  name text NOT NULL,
  role text NOT NULL DEFAULT 'reviewer',          -- admin | reviewer | viewer
  password_hash text NOT NULL,
  must_change boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz DEFAULT now(),
  last_login timestamptz
);

CREATE TABLE IF NOT EXISTS audit_log (
  id serial PRIMARY KEY,
  at timestamptz DEFAULT now(),
  user_id int,
  user_email text,
  action text NOT NULL,
  target text,
  detail jsonb,
  ip text
);
CREATE INDEX IF NOT EXISTS audit_at ON audit_log(at DESC);

-- One active ERP connection per workspace. Secrets are stored encrypted.
CREATE TABLE IF NOT EXISTS integrations (
  id serial PRIMARY KEY,
  kind text NOT NULL,                              -- odoo | rest | csv
  name text NOT NULL,
  config jsonb NOT NULL DEFAULT '{}',
  secret_enc text,
  active boolean NOT NULL DEFAULT true,
  allow_sandbox_writes boolean NOT NULL DEFAULT false,
  last_sync timestamptz,
  last_status text,
  vendor_count int
);

CREATE TABLE IF NOT EXISTS agent_traces (
  id serial PRIMARY KEY,
  run_id int REFERENCES runs(id) ON DELETE CASCADE,
  agent text NOT NULL,
  seq int NOT NULL,
  kind text NOT NULL,                              -- plan | thought | tool_call | observation | finding | final | note
  text text,
  data jsonb,
  at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_traces_run ON agent_traces(run_id, id);


CREATE TABLE IF NOT EXISTS notifications (
  id serial PRIMARY KEY,
  at timestamptz DEFAULT now(),
  kind text NOT NULL,
  severity text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  run_id int,
  delivered text,
  read boolean NOT NULL DEFAULT false
);

-- Conflict-of-interest register: employees, approvers, directors. Sensitive: never sent to a model raw.
CREATE TABLE IF NOT EXISTS insiders (
  id serial PRIMARY KEY,
  source text NOT NULL DEFAULT 'live',            -- live | sandbox
  ref text NOT NULL,                               -- pseudonymous id shown to AI (E-014)
  name text NOT NULL,
  role text,
  department text,
  email_domain text,
  phone_hash text,
  address text,
  bank_hash text,
  related text[] NOT NULL DEFAULT '{}',            -- declared relatives / associated companies
  UNIQUE (source, ref)
);

ALTER TABLE vendors_cache ADD COLUMN IF NOT EXISTS external_id text;
ALTER TABLE vendors_cache ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'erp';   -- erp | sandbox | local
ALTER TABLE vendors_cache ALTER COLUMN odoo_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS vendors_ext ON vendors_cache(source, external_id) WHERE external_id IS NOT NULL;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS purity int;
ALTER TABLE feedback ADD COLUMN IF NOT EXISTS by_user text;
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'analyst';  -- analyst | portal | sandbox
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS created_by text;
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS reference text;
`;

export const DEFAULT_POLICY = {
  // Fellegi–Sunter thresholds on log2 likelihood ratio
  fsLower: 0,
  fsUpper: 8,
  nameSureSimilarity: 0.93,
  adverseMediaConfidence: 0.5,
  autoApproveMaxFlagsInfo: 99,
  categories: {
    default: ['tax_registration', 'bank_proof'],
    contractor: ['tax_registration', 'bank_proof', 'insurance'],
  } as Record<string, string[]>,
  india: { requireMsmeCertIfClaimed: true },
  enabledCountries: ['IN', 'US', 'UK'],
  sanitisationK: 2,
  agents: { media: true, sanctions: true, footprint: true, maxSteps: 5 },
};

export async function migrate() {
  await pool.query(SCHEMA);
  await pool.query(
    `INSERT INTO org_policy(id, version, data) VALUES (1, 1, $1) ON CONFLICT (id) DO NOTHING`,
    [DEFAULT_POLICY],
  );
}

export async function getPolicy(): Promise<{ version: number; data: typeof DEFAULT_POLICY }> {
  const r = await q1(`SELECT version, data FROM org_policy WHERE id=1`);
  return { version: r.version, data: { ...DEFAULT_POLICY, ...r.data } };
}
