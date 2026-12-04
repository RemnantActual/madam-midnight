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
