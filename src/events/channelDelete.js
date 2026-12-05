const { AuditLogEvent } = require("discord.js");
const { COLORS, embed } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { findRecent } = require("../lib/auditLookup");
const { channelTypeName } = require("../lib/changeFormat");
const tempVoice = require("../lib/tempVoice");

module.exports = {
  name: "channelDelete",
  async execute(channel, client) {
    if (!channel.guild) return;
    if (tempVoice.isTempChannel(channel.id)) {
      tempVoice.forget(channel.id); // deleted by hand: drop its record
      return;
    }
    const entry = await findRecent(channel.guild, AuditLogEvent.ChannelDelete, (e) => e.target?.id === channel.id);
    const e = embed(COLORS.bad)
      .setDescription(`🗑️ **${channelTypeName(channel)} #${channel.name} has been deleted.**${channel.parentId ? `\nWas in <#${channel.parentId}>` : ""}`)
      .setFooter({ text: `Channel ID: ${channel.id}` });
    if (entry) e.addFields({ name: "By", value: `${entry.executor}`, inline: true });
    await sendLog(client, "serverLog", e);
  }
};
