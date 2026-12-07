const { AuditLogEvent } = require("discord.js");
const { COLORS, embed, clip } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { findRecent } = require("../lib/auditLookup");
const { skipMessage, snapshot } = require("../lib/messageLogGuard");
const messageStore = require("../lib/messageStore");
const gallery = require("../lib/gallery");

module.exports = {
  name: "messageDelete",
  async execute(message, client) {
    const snap = snapshot(message);
    messageStore.remove(message.id);
    await gallery.onPostDeleted(client, message);
    if (skipMessage(message, snap)) return;

    const e = embed(COLORS.bad).setFooter({ text: `Message ID: ${message.id}` });
    if (!snap) {
      e.setDescription(`🗑️ A message was deleted in <#${message.channelId}> (sent before the bot was logging, content unknown).`);
      return sendLog(client, "serverLog", e);
    }

    const author = await client.users.fetch(snap.authorId).catch(() => null);
    e.setAuthor({ name: snap.authorTag, iconURL: author?.displayAvatarURL() })
      .setDescription(`🗑️ Message by <@${snap.authorId}> deleted in <#${message.channelId}>`)
      .addFields({ name: "Content", value: clip(snap.content) });
    if (snap.attachments) e.addFields({ name: "Attachments", value: clip(snap.attachments) });

    // Someone else deleting it shows up in the audit log; a self-delete does not.
    const entry = message.guild
      ? await findRecent(
          message.guild,
          AuditLogEvent.MessageDelete,
          (en) => en.target?.id === snap.authorId && en.extra?.channel?.id === message.channelId,
          10000
        )
      : null;
    if (entry) e.addFields({ name: "Deleted by", value: `${entry.executor}`, inline: true });

    await sendLog(client, "serverLog", e);
  }
};
