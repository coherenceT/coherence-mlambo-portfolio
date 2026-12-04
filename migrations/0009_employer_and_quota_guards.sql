-- One application per employer, enforced by the database so concurrent runs and
-- later days cannot both claim the same employer.
CREATE TABLE IF NOT EXISTS recruitment_employer_claims (
  employer_key TEXT PRIMARY KEY,
  application_id TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'claimed' CHECK (state IN ('claimed', 'confirmed', 'uncertain')),
  claimed_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_employer_claims_state ON recruitment_employer_claims(state);

-- Confirmed sends stay in sent_count. In-flight and unresolved sends hold a slot in
-- reserved_count so the daily ceiling counts real messages, while send_unknown
-- applications stay locked and are never retried.
ALTER TABLE recruitment_submission_days ADD COLUMN reserved_count INTEGER NOT NULL DEFAULT 0;
