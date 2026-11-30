CREATE TABLE IF NOT EXISTS recruitment_jobs (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  source_job_id TEXT,
  url TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  company TEXT NOT NULL,
  location TEXT,
  market TEXT NOT NULL,
  description TEXT,
  employment_type TEXT,
  salary_text TEXT,
  eligibility_status TEXT NOT NULL DEFAULT 'unknown',
  match_score INTEGER NOT NULL DEFAULT 0 CHECK (match_score BETWEEN 0 AND 100),
  status TEXT NOT NULL DEFAULT 'discovered',
  discovered_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(source, source_job_id)
);

CREATE TABLE IF NOT EXISTS recruitment_applications (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES recruitment_jobs(id),
  status TEXT NOT NULL DEFAULT 'draft',
  tailored_cv_ref TEXT,
  cover_letter TEXT,
  recipient_email TEXT,
  gmail_message_id TEXT,
  submitted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(job_id)
);

CREATE TABLE IF NOT EXISTS recruitment_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  agent_status TEXT NOT NULL DEFAULT 'paused' CHECK (agent_status IN ('paused', 'running', 'stopped')),
  daily_limit INTEGER NOT NULL DEFAULT 50 CHECK (daily_limit BETWEEN 1 AND 50),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO recruitment_settings (id, agent_status, daily_limit) VALUES (1, 'paused', 50);

CREATE TABLE IF NOT EXISTS recruitment_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_recruitment_jobs_status ON recruitment_jobs(status);
CREATE INDEX IF NOT EXISTS idx_recruitment_jobs_market ON recruitment_jobs(market);
CREATE INDEX IF NOT EXISTS idx_recruitment_applications_status ON recruitment_applications(status);
CREATE INDEX IF NOT EXISTS idx_recruitment_audit_created ON recruitment_audit_log(created_at);
