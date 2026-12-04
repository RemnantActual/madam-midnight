const { AuditLogEvent } = require("discord.js");
const { COLORS, embed } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { findRecent } = require("../lib/auditLookup");

module.exports = {
  name: "guildBanRemove",
  async execute(ban, client) {
    const entry = await findRecent(ban.guild, AuditLogEvent.MemberBanRemove, (e) => e.target?.id === ban.user.id);
    const e = embed(COLORS.ok)
      .setAuthor({ name: "Member unbanned", iconURL: ban.user.displayAvatarURL() })
      .setDescription(`${ban.user} ${ban.user.tag}`)
      .setFooter({ text: `ID: ${ban.user.id}` });
    if (entry) e.addFields({ name: "Unbanned by", value: `${entry.executor}`, inline: true });
    await sendLog(client, "serverLog", e);
  }
};
