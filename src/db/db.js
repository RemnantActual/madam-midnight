const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const dbPath = process.env.DB_PATH || "./data/midnight.sqlite";
fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8"));

// Columns added after a table first shipped: older databases need them.
function addColumnIfMissing(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

addColumnIfMissing("support_tickets", "kind", "TEXT NOT NULL DEFAULT 'support'"); // Blackout
addColumnIfMissing("verification_tickets", "member_posted_at", "INTEGER");
addColumnIfMissing("checkin_status", "interval_hours", "INTEGER");
addColumnIfMissing("checkin_status", "last_reward_at", "INTEGER");
addColumnIfMissing("checkins", "food_water", "TEXT");

module.exports = db;
