const config = require("../config");
const { fetchAllMembers } = require("./members");

// Give every VERIFIED member any divider role they're missing -- covers
// dividers added after they were verified, and members verified by hand.
async function run(client) {
  const guild = client.guilds.cache.get(process.env.GUILD_ID) || client.guilds.cache.first();
  if (!guild) return;
  const members = await fetchAllMembers(guild);
  let updated = 0;
  for (const member of members.values()) {
    if (member.user.bot || !member.roles.cache.has(config.roles.verified)) continue;
    const missing = config.roles.verifiedDividers.filter((id) => !member.roles.cache.has(id));
    if (!missing.length) continue;
    try {
      await member.roles.add(missing, "Verified member: adding missing divider roles");
      updated++;
    } catch (err) {
      console.error(`Divider backfill failed for ${member.user.tag}:`, err.message);
    }
  }
  console.log(`Divider backfill: ${updated} verified member(s) updated.`);

  await require("./customRoles").syncDivider(guild, members);
}

module.exports = { run };
