-- Migration 0005: ChatGPT Remote MCP Server and Scoped Integration
CREATE TABLE IF NOT EXISTS recruitment_mcp_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'operator' CHECK (role IN ('read_only', 'operator', 'admin')),
  is_active INTEGER NOT NULL DEFAULT 1,
  expires_at INTEGER,
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_mcp_tokens_active ON recruitment_mcp_tokens(is_active);

CREATE TABLE IF NOT EXISTS recruitment_mcp_oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  scope TEXT NOT NULL,
  code_challenge TEXT,
  code_challenge_method TEXT,
  actor TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_mcp_oauth_expiry ON recruitment_mcp_oauth_codes(expires_at, used);

CREATE TABLE IF NOT EXISTS recruitment_mcp_confirmations (
  token TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_mcp_confirmations_expiry ON recruitment_mcp_confirmations(expires_at);
