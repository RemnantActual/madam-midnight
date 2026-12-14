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
  delete_at INTEGER, -- epoch ms; the thread is deleted once this passes
  member_posted_at INTEGER -- first post by the member; NULL = nothing yet (idle close)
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

-- Member message wipes (/delete, or leaving). cutoff_id is a snowflake: newer
-- messages (after a rejoin) are never touched. Pending jobs resume on startup.
CREATE TABLE IF NOT EXISTS purge_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  reason TEXT NOT NULL, -- command | left
  requested_by TEXT,
  cutoff_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | done | failed
  created_at INTEGER NOT NULL
);
-- Who was in the server, so leaves that happen while the bot is off are noticed.
CREATE TABLE IF NOT EXISTS member_roster (
  user_id TEXT PRIMARY KEY
);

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

-- One-time 500 Tributes starting balance (economy.startingBalance).
CREATE TABLE IF NOT EXISTS starting_bonus (
  user_id TEXT PRIMARY KEY,
  given_at INTEGER NOT NULL
);

-- Check-ins. Times are epoch ms. interval_hours NULL = checkIns.intervalHours.
CREATE TABLE IF NOT EXISTS checkin_status (
  user_id TEXT PRIMARY KEY,
  last_checkin_at INTEGER,
  interval_hours INTEGER,
  last_reward_at INTEGER
);
CREATE TABLE IF NOT EXISTS checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  mentally TEXT,
  spiritually TEXT,
  physically TEXT,
  food_water TEXT,
  notes TEXT,
  checked_in_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_checkins_user ON checkins (user_id, checked_in_at);
CREATE TABLE IF NOT EXISTS missed_checkin_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  alerted_at INTEGER NOT NULL,
  window_started_at INTEGER,
  channel_id TEXT,
  message_id TEXT -- set after the alert is posted
);
CREATE INDEX IF NOT EXISTS idx_mca_user ON missed_checkin_alerts (user_id, alerted_at);
-- Every reminder DM sent, so stale ones can be deleted later.
CREATE TABLE IF NOT EXISTS poke_dms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_poke_user ON poke_dms (user_id);

-- Custom voice channels made from the hub (tempVoice). Permits and blocks
-- live as Discord permission overwrites on the channel itself.
CREATE TABLE IF NOT EXISTS temp_voice (
  channel_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  panel_message_id TEXT,
  locked INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tv_owner ON temp_voice (owner_id);

-- The last DISBOARD bump (one row). reminded_at NULL = reminder not sent yet.
CREATE TABLE IF NOT EXISTS bump_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_message_id TEXT NOT NULL,
  bumped_at INTEGER NOT NULL,
  user_id TEXT,
  reminded_at INTEGER
);

-- Bets held by an unfinished game (blackjack). Refunded on startup.
CREATE TABLE IF NOT EXISTS gamble_holds (
  user_id TEXT PRIMARY KEY,
  game TEXT NOT NULL,
  bet INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
