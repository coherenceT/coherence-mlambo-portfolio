ALTER TABLE recruitment_jobs ADD COLUMN match_reason TEXT;
ALTER TABLE recruitment_jobs ADD COLUMN matched_skills TEXT NOT NULL DEFAULT '[]';
