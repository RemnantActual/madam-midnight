const config = require("../config");
const db = require("../db/db");

const NAME = config.economy.currencyName;
const EMOJI = config.economy.emoji;

const q = {
  get: db.prepare("SELECT balance FROM wallets WHERE user_id = ?"),
  ensure: db.prepare("INSERT INTO wallets (user_id, balance) VALUES (?, 0) ON CONFLICT(user_id) DO NOTHING"),
  change: db.prepare("UPDATE wallets SET balance = balance + ? WHERE user_id = ?"),
  log: db.prepare("INSERT INTO tribute_log (user_id, amount, reason, actor_id, created_at) VALUES (?, ?, ?, ?, ?)"),
  top: db.prepare("SELECT user_id, balance FROM wallets WHERE balance > 0 ORDER BY balance DESC LIMIT ?")
};

function balance(userId) {
  return q.get.get(userId)?.balance ?? 0;
}

// Credit `amount` (> 0). Safe inside another db.transaction.
const add = db.transaction((userId, amount, reason, actorId = null) => {
  amount = Math.floor(amount);
  if (amount <= 0) return balance(userId);
  q.ensure.run(userId);
  q.change.run(amount, userId);
  q.log.run(userId, amount, reason, actorId, Date.now());
  return balance(userId);
});

// Debit `amount` (> 0). Returns false (and changes nothing) if funds are short.
const spend = db.transaction((userId, amount, reason, actorId = null) => {
  amount = Math.floor(amount);
  if (amount <= 0) return true;
  if (balance(userId) < amount) return false;
  q.change.run(-amount, userId);
  q.log.run(userId, -amount, reason, actorId, Date.now());
  return true;
});

// Staff "take": removes up to `amount`, never below zero. Returns amount taken.
const take = db.transaction((userId, amount, reason, actorId) => {
  const taken = Math.min(Math.floor(amount), balance(userId));
  if (taken > 0) {
    q.change.run(-taken, userId);
    q.log.run(userId, -taken, reason, actorId, Date.now());
  }
  return taken;
});

function format(amount) {
  return `${EMOJI} **${Number(amount).toLocaleString("en-US")}** ${NAME}`;
}

function top(limit = 10) {
  return q.top.all(limit);
}

module.exports = { balance, add, spend, take, format, top, NAME, EMOJI };
