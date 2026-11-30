-- Migration 0006: Support multi-source runs, reports, and expanded status tracking
DROP INDEX IF EXISTS idx_recruitment_source_runs_daily_guard;
CREATE INDEX IF NOT EXISTS idx_recruitment_source_runs_run_date ON recruitment_source_runs(run_date);

CREATE TABLE IF NOT EXISTS recruitment_reports (
  id TEXT PRIMARY KEY,
  report_type TEXT NOT NULL, -- 'daily', 'weekly', 'alert'
  report_date TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  sent_via_email INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_recruitment_reports_date ON recruitment_reports(report_date, report_type);
