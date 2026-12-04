-- Mlambo I.T. Solutions — Agency Operating System
-- Replaces the recruitment schema with a B2B agency schema: prospects, CRM,
-- sales pipeline, proposals, clients, projects, monitoring, finance, marketing.
-- The recruitment tables are left untouched (not dropped) so no history is lost;
-- they are simply no longer read or written by the application.

-- ── Settings (pricing, currency, sending flags) ────────────────────────────
CREATE TABLE IF NOT EXISTS agency_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO agency_settings (key, value) VALUES
  ('company_name', 'Mlambo I.T. Solutions'),
  ('company_website', 'https://mlamboitsolutions.netlify.app/'),
  ('company_email', ''),
  ('base_currency', 'ZAR'),
  ('display_currencies', 'ZAR,USD,GBP'),
  ('fx_ZAR_USD', '0.055'),
  ('fx_ZAR_GBP', '0.043'),
  ('fx_updated_at', ''),
  ('price_lead_capture_min', '15000'),
  ('price_lead_capture_max', '25000'),
  ('price_ai_booking_min', '35000'),
  ('price_ai_booking_max', '65000'),
  ('price_ops_automation_min', '80000'),
  ('price_ops_automation_max', '150000'),
  ('outreach_sending_enabled', 'false'),
  ('outreach_daily_limit', '30'),
  ('autosend_enabled', 'false'),
  ('autosend_max_step', '2'),
  ('autosend_wait_days', '4'),
  ('outreach_compliance_note', 'Manual approval required. Respect POPIA (ZA), GDPR/PECR (UK), CAN-SPAM (US). Opt-out requests must be honoured immediately.');

-- ── Prospects: the top of the funnel ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS agency_prospects (
  id TEXT PRIMARY KEY,
  company_name TEXT NOT NULL,
  website TEXT,
  domain TEXT,
  country TEXT NOT NULL,               -- US | UK | ZA
  region TEXT,
  city TEXT,
  industry TEXT,
  business_size TEXT,                  -- solo | small | mid | large
  description TEXT,
  contact_name TEXT,
  contact_role TEXT,
  email TEXT,
  phone TEXT,
  linkedin_url TEXT,
  source TEXT NOT NULL,                -- manual | csv | google_places | ... 
  source_ref TEXT,
  google_place_id TEXT,
  google_rating REAL,
  google_reviews INTEGER,
  google_maps_url TEXT,
  google_query TEXT,
  problems TEXT,                       -- JSON array of identified problems
  opportunities TEXT,                  -- JSON array of automation opportunities
  est_deal_value REAL DEFAULT 0,
  currency TEXT DEFAULT 'ZAR',
  lead_score INTEGER DEFAULT 0,
  score_reason TEXT,
  priority TEXT DEFAULT 'normal',      -- low | normal | high
  status TEXT NOT NULL DEFAULT 'discovered',
  opted_out INTEGER NOT NULL DEFAULT 0,
  discovery_date TEXT NOT NULL DEFAULT (datetime('now')),
  last_contact_at TEXT,
  next_follow_up_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(country, company_name, city)
);
CREATE INDEX IF NOT EXISTS idx_prospects_status ON agency_prospects(status);
CREATE INDEX IF NOT EXISTS idx_prospects_country ON agency_prospects(country);
CREATE INDEX IF NOT EXISTS idx_prospects_industry ON agency_prospects(industry);
CREATE INDEX IF NOT EXISTS idx_prospects_followup ON agency_prospects(next_follow_up_at);

-- ── Business intelligence reports (one per prospect run) ──────────────────
CREATE TABLE IF NOT EXISTS agency_research (
  id TEXT PRIMARY KEY,
  prospect_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',  -- draft | complete | failed
  offers TEXT,                           -- what the business sells
  online_presence TEXT,
  contact_methods TEXT,                  -- JSON
  booking_flow TEXT,
  lead_capture TEXT,
  observations TEXT,                     -- JSON array {text, evidence, verified}
  opportunities TEXT,                    -- JSON array {text, service, value, confidence}
  recommended_service TEXT,
  est_value REAL,
  currency TEXT,
  raw_html_excerpt TEXT,
  fetched_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(prospect_id)
);

-- ── Activity timeline: every interaction on a prospect, deal, client ──────
CREATE TABLE IF NOT EXISTS agency_activities (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,            -- prospect | deal | client | project
  entity_id TEXT NOT NULL,
  kind TEXT NOT NULL,                   -- note | call | email_sent | email_reply | meeting | stage_change | proposal | task | system
  subject TEXT,
  body TEXT,
  actor TEXT,
  meta TEXT,                            -- JSON
  occurred_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_activities_entity ON agency_activities(entity_type, entity_id, occurred_at DESC);

-- ── Outreach messages (drafts require approval) ───────────────────────────
CREATE TABLE IF NOT EXISTS agency_outreach (
  id TEXT PRIMARY KEY,
  prospect_id TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'email', -- email | linkedin | contact_form | whatsapp
  direction TEXT NOT NULL DEFAULT 'outbound',
  step INTEGER NOT NULL DEFAULT 1,       -- 1 = cold, 2+ = follow-up
  subject TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',  -- draft | approved | sent | replied | bounced | opted_out
  approved_by TEXT,
  approved_at TEXT,
  sent_at TEXT,
  reply_at TEXT,
  classification TEXT,                   -- interested | not_now | not_interested | unsubscribe | other
  compliance_checked INTEGER NOT NULL DEFAULT 0,
  recipient TEXT,                        -- the exact address approved for sending
  provider_message_id TEXT,              -- Gmail's message id, the proof it was accepted
  error TEXT,                            -- why a send failed, or that it is unknown
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_outreach_prospect ON agency_outreach(prospect_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_outreach_status ON agency_outreach(status);

-- ── Deals / sales pipeline ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS agency_deals (
  id TEXT PRIMARY KEY,
  prospect_id TEXT,
  client_id TEXT,
  title TEXT NOT NULL,
  service TEXT,
  stage TEXT NOT NULL DEFAULT 'qualified',
  value REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'ZAR',
  probability INTEGER NOT NULL DEFAULT 20,
  expected_close_date TEXT,
  country TEXT,
  industry TEXT,
  owner TEXT,
  notes TEXT,
  won_at TEXT,
  lost_at TEXT,
  lost_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_deals_stage ON agency_deals(stage);

-- ── Proposals ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS agency_proposals (
  id TEXT PRIMARY KEY,
  deal_id TEXT,
  prospect_id TEXT,
  client_id TEXT,
  reference TEXT NOT NULL,
  title TEXT NOT NULL,
  client_name TEXT NOT NULL,
  client_contact TEXT,
  business_problem TEXT,
  proposed_solution TEXT,
  scope TEXT,
  deliverables TEXT,                    -- JSON array
  timeline TEXT,                        -- JSON array {phase, weeks}
  pricing TEXT,                         -- JSON {oneTime, recurring, currency}
  milestones TEXT,                      -- JSON array {name, percent, amount}
  terms TEXT,
  status TEXT NOT NULL DEFAULT 'draft', -- draft | sent | accepted | declined | expired
  valid_until TEXT,
  sent_at TEXT,
  accepted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ── Clients (converted from won deals) ────────────────────────────────────
CREATE TABLE IF NOT EXISTS agency_clients (
  id TEXT PRIMARY KEY,
  prospect_id TEXT,
  company_name TEXT NOT NULL,
  contact_name TEXT,
  email TEXT,
  phone TEXT,
  country TEXT,
  industry TEXT,
  website TEXT,
  services TEXT,                        -- JSON array
  project_value REAL DEFAULT 0,
  mrr REAL DEFAULT 0,
  currency TEXT DEFAULT 'ZAR',
  status TEXT NOT NULL DEFAULT 'active',-- active | paused | churned
  agreement_url TEXT,
  technical_requirements TEXT,
  access_notes TEXT,
  support_notes TEXT,
  onboarded_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ── Projects (delivery) ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS agency_projects (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  name TEXT NOT NULL,
  scope TEXT,
  stage TEXT NOT NULL DEFAULT 'planning',
  start_date TEXT,
  expected_completion TEXT,
  dev_status TEXT DEFAULT 'not_started',
  testing_status TEXT DEFAULT 'not_started',
  deployment_status TEXT DEFAULT 'not_started',
  outstanding TEXT,
  internal_notes TEXT,
  value REAL DEFAULT 0,
  currency TEXT DEFAULT 'ZAR',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_projects_client ON agency_projects(client_id);

CREATE TABLE IF NOT EXISTS agency_tasks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT,
  status TEXT NOT NULL DEFAULT 'todo',   -- todo | doing | done | blocked
  milestone TEXT,
  due_date TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON agency_tasks(project_id, status);

-- ── Automation monitoring ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS agency_integrations (
  id TEXT PRIMARY KEY,
  client_id TEXT,
  project_id TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'api',      -- api | workflow | ai | webhook | crm
  provider TEXT,
  status TEXT NOT NULL DEFAULT 'not_configured', -- not_configured | configured | healthy | degraded | failing
  health_url TEXT,
  last_checked_at TEXT,
  last_error TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS agency_runs (
  id TEXT PRIMARY KEY,
  integration_id TEXT NOT NULL,
  status TEXT NOT NULL,                  -- success | failed
  duration_ms INTEGER,
  error TEXT,
  cost REAL DEFAULT 0,
  ran_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_runs_integration ON agency_runs(integration_id, ran_at DESC);

-- ── Finance ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS agency_invoices (
  id TEXT PRIMARY KEY,
  client_id TEXT,
  project_id TEXT,
  reference TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'one_time', -- one_time | recurring
  amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'ZAR',
  status TEXT NOT NULL DEFAULT 'draft',  -- draft | sent | paid | overdue | void
  issued_at TEXT,
  due_at TEXT,
  paid_at TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON agency_invoices(status);

CREATE TABLE IF NOT EXISTS agency_expenses (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,                -- api | software | hosting | contractor | other
  vendor TEXT,
  description TEXT,
  amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'ZAR',
  recurring INTEGER NOT NULL DEFAULT 0,
  incurred_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ── Marketing studio ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS agency_campaigns (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  channel TEXT NOT NULL,                 -- facebook | instagram | linkedin | google | email | landing
  country TEXT,
  industry TEXT,
  objective TEXT,
  budget REAL DEFAULT 0,
  currency TEXT DEFAULT 'ZAR',
  start_date TEXT,
  end_date TEXT,
  status TEXT NOT NULL DEFAULT 'draft',  -- draft | running | paused | complete
  leads_generated INTEGER NOT NULL DEFAULT 0,
  conversions INTEGER NOT NULL DEFAULT 0,
  spend REAL DEFAULT 0,
  content TEXT,                          -- JSON array of generated assets
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ── Assistant conversations ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS agency_assistant (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  answer TEXT,
  context_used TEXT,
  missing TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ── Audit log for every mutating call ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS agency_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
