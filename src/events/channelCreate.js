const { AuditLogEvent } = require("discord.js");
const { COLORS, embed } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { findRecent } = require("../lib/auditLookup");
const { channelTypeName } = require("../lib/changeFormat");
const tempVoice = require("../lib/tempVoice");

module.exports = {
  name: "channelCreate",
  async execute(channel, client) {
    if (!channel.guild) return;
    const entry = await findRecent(channel.guild, AuditLogEvent.ChannelCreate, (e) => e.target?.id === channel.id);
    // Custom voice channels come and go all day; the bot records them itself.
    // Checked after the audit lookup, by which time the bot has saved the channel.
    if (tempVoice.isTempChannel(channel.id)) return;
    const e = embed(COLORS.ok)
      .setDescription(`📁 **${channelTypeName(channel)} ${channel} has been created.**${channel.parentId ? `\nIn <#${channel.parentId}>` : ""}`)
      .setFooter({ text: `Channel ID: ${channel.id}` });
    if (entry) e.addFields({ name: "By", value: `${entry.executor}`, inline: true });
    await sendLog(client, "serverLog", e);
  }
};
