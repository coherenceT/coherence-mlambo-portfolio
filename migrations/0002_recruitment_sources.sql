CREATE TABLE IF NOT EXISTS recruitment_source_runs (
  id TEXT PRIMARY KEY,
  run_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  checked_count INTEGER NOT NULL DEFAULT 0,
  inserted_count INTEGER NOT NULL DEFAULT 0,
  details TEXT,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_recruitment_source_runs_date ON recruitment_source_runs(run_date, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_recruitment_source_runs_daily_guard ON recruitment_source_runs(run_date) WHERE status IN ('running', 'completed');
