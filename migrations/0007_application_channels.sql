-- Migration 0007: application channels (email vs employer ATS page)
-- The application record keeps the URL the application was actually made against.
ALTER TABLE recruitment_applications ADD COLUMN apply_url TEXT;

-- Channel used for each application: 'email' (Gmail draft sent), 'ats' (employer application page).
ALTER TABLE recruitment_applications ADD COLUMN channel TEXT;

-- Backfill: everything already in the table went through Gmail.
UPDATE recruitment_applications SET channel = 'email' WHERE channel IS NULL;

CREATE INDEX IF NOT EXISTS idx_recruitment_applications_status ON recruitment_applications(status);
