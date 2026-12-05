const config = require("../config");
const { COLORS, embed } = require("./embeds");
const { sendLog } = require("./logChannels");
const support = require("./support");
const { fetchAllMembers } = require("./members");

const SAFEWORD = /\bobsidian\b/i;
const COOLDOWN_MS = 60 * 1000;
const lastSafeword = new Map(); // userId -> timestamp

// source: undefined for the Play Status menu, or the message where the
// member said the safeword.
function describe(member, source) {
  return source
    ? `said the safeword **obsidian** in ${source.channel} ([jump](${source.url}))`
    : "selected **Blackout**";
}

// Open (or re-ping) a private thread in the kinky roles channel and DM every
// Owner/Staff member a link to it.
async function trigger(member, { source } = {}) {
  const client = member.client;
  const what = describe(member, source);
  let thread;
  let reused = false;

  const existing = await support.findOpen(client, member.id, "blackout");
  if (existing) {
    thread = existing.thread;
    reused = true;
    await thread
      .send({
        content: `🚨 ${member} ${what} again. <@&${config.roles.owner}> <@&${config.roles.staff}>`,
        allowedMentions: { users: [member.id], roles: [config.roles.owner, config.roles.staff] }
      })
      .catch(() => {});
  } else {
    const channel = await client.channels.fetch(config.channels.kinkyRoles).catch(() => null);
    if (!channel) throw new Error("Kinky roles channel not found");
    ({ thread } = await support.createTicketThread({
      member,
      channel,
      kind: "blackout",
      namePrefix: "blackout",
      intro: embed(COLORS.bad).setDescription(
        `🚨 **${member} ${what}: emergency, staff intervention needed.**\n\n` +
          `${member}, staff have been alerted and will be with you as soon as possible. You can talk here privately; only you and staff can see this thread.\n\n` +
          "Staff: respond here first. Press **CLOSE** once the member is safe."
      )
    }));
  }

  // DM every human with the Owner or Staff role.
  const members = await fetchAllMembers(member.guild);
  const staff = members.filter(
    (m) => !m.user.bot && m.id !== member.id && (m.roles.cache.has(config.roles.owner) || m.roles.cache.has(config.roles.staff))
  );
  const where = source ? ` (said **obsidian** in #${source.channel.name}: ${source.url})` : "";
  const text = `🚨 **BLACKOUT** in **${member.guild.name}**: ${member.user.tag} (${member}) needs staff intervention now${where}.\n➡️ Thread: ${thread.url}`;
  let delivered = 0;
  for (const m of staff.values()) {
    if (await m.send(text).then(() => true).catch(() => false)) delivered++;
  }

  await sendLog(
    client,
    "ticketLog",
    embed(COLORS.bad)
      .setTitle(reused ? "🚨 Blackout re-triggered" : "🚨 Blackout")
      .addFields(
        { name: "Member", value: `${member} (${member.user.tag}, ${member.id})` },
        { name: "Trigger", value: source ? `Safeword in ${source.channel} ([jump](${source.url}))` : "Play Status menu" },
        { name: "Thread", value: `${thread}`, inline: true },
        { name: "Staff DMs delivered", value: `${delivered} of ${staff.size}`, inline: true }
      )
  );
  return { thread, delivered, staffCount: staff.size, reused };
}

// Safeword path: set Play Status to Blackout, then alert staff.
async function activate(member, { source } = {}) {
  const play = config.kinkyMenus.play.options;
  const blackoutId = play.find((o) => o.blackout).roleId;
  const others = play.filter((o) => !o.blackout && member.roles.cache.has(o.roleId)).map((o) => o.roleId);
  try {
    if (others.length) await member.roles.remove(others, "Safeword: Play Status set to Blackout");
    if (!member.roles.cache.has(blackoutId)) await member.roles.add(blackoutId, "Safeword: Play Status set to Blackout");
  } catch (err) {
    console.error("Safeword: couldn't set Blackout role:", err.message); // still alert staff
  }
  return trigger(member, { source });
}

// Called for every guild message. Returns true if it triggered.
async function checkMessage(message) {
  if (!message.guild || message.author?.bot || !SAFEWORD.test(message.content || "")) return false;
  const now = Date.now();
  if (now - (lastSafeword.get(message.author.id) || 0) < COOLDOWN_MS) return false;
  lastSafeword.set(message.author.id, now);

  const member = message.member || (await message.guild.members.fetch(message.author.id).catch(() => null));
  if (!member) return false;
  await message.react("🚨").catch(() => {});
  await activate(member, { source: message });
  return true;
}

module.exports = { trigger, activate, checkMessage };
