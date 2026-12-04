CREATE TABLE IF NOT EXISTS verification_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  thread_id TEXT,
  control_message_id TEXT, -- the thread message with ACCEPT/DENY
  status TEXT NOT NULL DEFAULT 'open', -- open | accepted | denied_retry | kicked | banned | left | closed
  opened_at INTEGER NOT NULL,
  decided_by TEXT,
  decided_at INTEGER,
  reason TEXT,
  delete_at INTEGER -- epoch ms; the thread is deleted once this passes
);
CREATE INDEX IF NOT EXISTS idx_vt_user_status ON verification_tickets (user_id, status);
CREATE INDEX IF NOT EXISTS idx_vt_delete_at ON verification_tickets (delete_at);

-- Copies of recent messages so edit/delete logs can show content even after
-- a restart (Discord only sends the id of a deleted message). Never holds
-- anything from verification threads; pruned after messageLog.retentionDays.
CREATE TABLE IF NOT EXISTS message_cache (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_tag TEXT NOT NULL,
  content TEXT,
  attachments TEXT, -- comma-separated file names, never URLs
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mc_created ON message_cache (created_at);

CREATE TABLE IF NOT EXISTS support_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  channel_id TEXT NOT NULL, -- where /gethelp was used
  thread_id TEXT,
  topic TEXT,
  kind TEXT NOT NULL DEFAULT 'support', -- support | blackout
  status TEXT NOT NULL DEFAULT 'open', -- open | closed
  opened_at INTEGER NOT NULL,
  closed_by TEXT,
  closed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_st_user_status ON support_tickets (user_id, status);
