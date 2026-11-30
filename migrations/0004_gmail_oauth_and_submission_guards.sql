CREATE TABLE IF NOT EXISTS recruitment_google_oauth_states (
  state_hash TEXT PRIMARY KEY,
  actor_email TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_google_oauth_states_expiry ON recruitment_google_oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS recruitment_google_connection (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  connected_email TEXT NOT NULL,
  refresh_token_ciphertext TEXT NOT NULL,
  refresh_token_iv TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

ALTER TABLE recruitment_applications ADD COLUMN gmail_draft_id TEXT;
ALTER TABLE recruitment_applications ADD COLUMN sent_to_email TEXT;

CREATE TABLE IF NOT EXISTS recruitment_submission_days (
  day_utc TEXT PRIMARY KEY,
  sent_count INTEGER NOT NULL DEFAULT 0 CHECK (sent_count BETWEEN 0 AND 50),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
