const config = require("../config");
const db = require("../db/db");
const economy = require("./economy");
const { fetchAllMembers } = require("./members");

const AMOUNT = config.economy.startingBalance || 0;

const q = {
  claim: db.prepare("INSERT INTO starting_bonus (user_id, given_at) VALUES (?, ?) ON CONFLICT(user_id) DO NOTHING")
};

// Pays the starting balance once per member, ever. Returns true if paid now.
const grant = db.transaction((userId) => {
  if (AMOUNT <= 0) return false;
  if (q.claim.run(userId, Date.now()).changes === 0) return false;
  economy.add(userId, AMOUNT, "Starting balance");
  return true;
});

// Give it to every verified member who hasn't had it (safe to run every boot).
async function run(client) {
  if (AMOUNT <= 0) return;
  const guild = client.guilds.cache.get(process.env.GUILD_ID) || client.guilds.cache.first();
  if (!guild) return;
  const members = await fetchAllMembers(guild);
  let paid = 0;
  for (const member of members.values()) {
    if (member.user.bot || !member.roles.cache.has(config.roles.verified)) continue;
    if (grant(member.id)) paid++;
  }
  console.log(`Starting balance: paid ${paid} verified member(s).`);
}

module.exports = { grant, run };
