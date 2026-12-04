const config = require("../config");
const { COLORS, embed } = require("./embeds");
const { sendLog } = require("./logChannels");
const support = require("./support");

// Member picked the Blackout play status: open (or reuse) a private thread in
// the kinky roles channel and DM every Owner/Staff member a link to it.
async function trigger(member) {
  const client = member.client;
  let thread;
  let reused = false;

  const existing = await support.findOpen(client, member.id, "blackout");
  if (existing) {
    thread = existing.thread;
    reused = true;
    await thread
      .send({
        content: `🚨 ${member} selected **Blackout** again. <@&${config.roles.owner}> <@&${config.roles.staff}>`,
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
        `🚨 **${member} selected Blackout: emergency, staff intervention needed.**\n\n` +
          `${member}, staff have been alerted and will be with you as soon as possible. You can talk here privately; only you and staff can see this thread.\n\n` +
          "Staff: respond here first. Press **CLOSE** once the member is safe."
      )
    }));
  }

  // DM every human with the Owner or Staff role.
  const members = await member.guild.members.fetch();
  const staff = members.filter(
    (m) => !m.user.bot && m.id !== member.id && (m.roles.cache.has(config.roles.owner) || m.roles.cache.has(config.roles.staff))
  );
  const text = `🚨 **BLACKOUT** in **${member.guild.name}**: ${member.user.tag} (${member}) needs staff intervention now.\n➡️ ${thread.url}`;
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
        { name: "Thread", value: `${thread}`, inline: true },
        { name: "Staff DMs delivered", value: `${delivered} of ${staff.size}`, inline: true }
      )
  );
  return { thread, delivered, staffCount: staff.size, reused };
}

module.exports = { trigger };
