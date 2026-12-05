// One-time top-up after raising leveling.tributesPerLevel.
// Pays every member the difference for levels they were already rewarded for
// at the old rate. Refuses to run twice (checks tribute_log).
//
//   node scripts/topup-level-rewards.js [oldRate]     (oldRate defaults to 10)
//
// Run from the bot folder (the DB path is relative to it).
require("dotenv").config();
const config = require("../src/config");
const db = require("../src/db/db");
const economy = require("../src/lib/economy");

const REASON = "Level reward rate increase";
const oldRate = Number(process.argv[2] ?? 10);
const newRate = config.leveling.tributesPerLevel;
const delta = newRate - oldRate;

if (!Number.isFinite(oldRate) || delta <= 0) {
  console.error(`Nothing to do: old rate ${oldRate}, new rate ${newRate}.`);
  process.exit(1);
}
if (db.prepare("SELECT 1 FROM tribute_log WHERE reason = ? LIMIT 1").get(REASON)) {
  console.error("Top-up already ran (found it in tribute_log). Not paying again.");
  process.exit(1);
}

const rows = db.prepare("SELECT user_id, max_level_rewarded AS lvl FROM levels WHERE max_level_rewarded > 0").all();
let members = 0;
let total = 0;
db.transaction(() => {
  for (const { user_id, lvl } of rows) {
    const amount = (delta * lvl * (lvl + 1)) / 2;
    economy.add(user_id, amount, REASON);
    members++;
    total += amount;
  }
})();
console.log(`Paid ${total.toLocaleString("en-US")} ${economy.NAME} to ${members} member(s) (${oldRate} -> ${newRate} per level).`);
