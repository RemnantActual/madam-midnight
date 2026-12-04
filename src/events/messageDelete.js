const { AuditLogEvent } = require("discord.js");
const { COLORS, embed, clip } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { findRecent } = require("../lib/auditLookup");
const { skipMessage, attachmentNames } = require("../lib/messageLogGuard");

module.exports = {
  name: "messageDelete",
  async execute(message, client) {
    if (skipMessage(message)) return;

    const e = embed(COLORS.bad).setFooter({ text: `Message ID: ${message.id}` });
    if (message.partial || !message.author) {
      e.setDescription(`🗑️ A message was deleted in <#${message.channelId}> (not cached, content unknown).`);
      return sendLog(client, "serverLog", e);
    }

    e.setAuthor({ name: message.author.tag, iconURL: message.author.displayAvatarURL() })
      .setDescription(`🗑️ Message by ${message.author} deleted in <#${message.channelId}>`)
      .addFields({ name: "Content", value: clip(message.content) });
    const files = attachmentNames(message);
    if (files) e.addFields({ name: "Attachments", value: clip(files) });

    // Someone else deleting it shows up in the audit log; a self-delete does not.
    const entry = message.guild
      ? await findRecent(
          message.guild,
          AuditLogEvent.MessageDelete,
          (en) => en.target?.id === message.author.id && en.extra?.channel?.id === message.channelId,
          10000
        )
      : null;
    if (entry) e.addFields({ name: "Deleted by", value: `${entry.executor}`, inline: true });

    await sendLog(client, "serverLog", e);
  }
};
