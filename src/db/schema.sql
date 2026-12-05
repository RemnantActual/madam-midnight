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

-- Levelling. xp decays after leveling.graceDays without activity;
-- max_level_rewarded stops tributes being paid twice for the same level.
CREATE TABLE IF NOT EXISTS levels (
  user_id TEXT PRIMARY KEY,
  xp REAL NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 0,
  last_active INTEGER NOT NULL,
  last_decay_at INTEGER,
  max_level_rewarded INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_levels_active ON levels (last_active);

-- Tributes never decay. Every change is recorded in tribute_log.
CREATE TABLE IF NOT EXISTS wallets (
  user_id TEXT PRIMARY KEY,
  balance INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS tribute_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  amount INTEGER NOT NULL, -- positive = credit, negative = debit
  reason TEXT,
  actor_id TEXT, -- staff member who made a manual change, else null
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tl_user ON tribute_log (user_id);

CREATE TABLE IF NOT EXISTS auctions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL,
  message_id TEXT,
  item TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  start_bid INTEGER NOT NULL,
  min_increment INTEGER NOT NULL,
  top_bidder TEXT,
  top_bid INTEGER,
  ends_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- open | ended | cancelled
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auctions_status ON auctions (status, ends_at);

CREATE TABLE IF NOT EXISTS custom_roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL, -- new | edit
  name TEXT NOT NULL,
  color INTEGER NOT NULL,
  price_paid INTEGER NOT NULL,
  role_id TEXT, -- set once approved (or the role being edited)
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | denied | removed
  review_message_id TEXT,
  decided_by TEXT,
  reason TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cr_user_status ON custom_roles (user_id, status);

CREATE TABLE IF NOT EXISTS introductions (
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL, -- dom | sub | switch
  channel_id TEXT NOT NULL,
  message_ids TEXT NOT NULL, -- comma-separated bot repost message ids
  thread_id TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind)
);
CREATE TABLE IF NOT EXISTS intro_bonus (
  user_id TEXT PRIMARY KEY,
  given_at INTEGER NOT NULL
);
