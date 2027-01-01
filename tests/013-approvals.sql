-- migrations/012-approvals.sql

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL,
  target TEXT NOT NULL,
  approved_by INTEGER,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_approvals_token
ON approvals(token);

CREATE INDEX IF NOT EXISTS idx_approvals_purpose_target
ON approvals(purpose, target);