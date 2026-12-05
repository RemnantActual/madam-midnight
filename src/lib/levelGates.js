const config = require("../config");
const db = require("../db/db");
const { isStaff } = require("./permissions");

// Minimum levels from config.leveling.requirements: camera, auctions, events.
const REQ = config.leveling.requirements || {};

// Highest level ever reached, so XP decay doesn't take away access already earned.
const q = { get: db.prepare("SELECT level, max_level_rewarded FROM levels WHERE user_id = ?") };

function highestLevel(userId) {
  const row = q.get.get(userId);
  return row ? Math.max(row.level, row.max_level_rewarded) : 0;
}

// Staff skip every requirement. `member` may be null (then only the level counts).
function meets(member, userId, gate) {
  const needed = REQ[gate] || 0;
  if (needed <= 0) return true;
  if (member && isStaff(member)) return true;
  return highestLevel(userId) >= needed;
}

module.exports = { REQ, highestLevel, meets };
