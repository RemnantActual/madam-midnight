const { AuditLogEvent } = require("discord.js");
const { COLORS, embed, clip } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { findRecent } = require("../lib/auditLookup");

module.exports = {
  name: "guildBanAdd",
  async execute(ban, client) {
    const entry = await findRecent(ban.guild, AuditLogEvent.MemberBanAdd, (e) => e.target?.id === ban.user.id);
    const reason = entry?.reason || ban.reason;
    const e = embed(COLORS.bad)
      .setAuthor({ name: "Member banned", iconURL: ban.user.displayAvatarURL() })
      .setDescription(`${ban.user} ${ban.user.tag}`)
      .setFooter({ text: `ID: ${ban.user.id}` });
    if (entry) e.addFields({ name: "Banned by", value: `${entry.executor}`, inline: true });
    if (reason) e.addFields({ name: "Reason", value: clip(reason) });
    await sendLog(client, "serverLog", e);
  }
};
