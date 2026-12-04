const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const dbPath = process.env.DB_PATH || "./data/midnight.sqlite";
fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8"));

// support_tickets.kind was added with Blackout; older databases need it.
const supportColumns = db.prepare("PRAGMA table_info(support_tickets)").all().map((c) => c.name);
if (!supportColumns.includes("kind")) db.exec("ALTER TABLE support_tickets ADD COLUMN kind TEXT NOT NULL DEFAULT 'support'");

module.exports = db;
