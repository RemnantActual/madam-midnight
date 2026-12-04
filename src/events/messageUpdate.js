const { COLORS, embed, clip } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { skipMessage } = require("../lib/messageLogGuard");

module.exports = {
  name: "messageUpdate",
  async execute(oldMessage, newMessage, client) {
    if (newMessage.partial) newMessage = await newMessage.fetch().catch(() => null);
    if (!newMessage || skipMessage(newMessage)) return;
    // Embeds loading or a pin also fire this event; only text edits count.
    if (!oldMessage.partial && oldMessage.content === newMessage.content) return;

    await sendLog(
      client,
      "serverLog",
      embed(COLORS.warn)
        .setAuthor({ name: newMessage.author.tag, iconURL: newMessage.author.displayAvatarURL() })
        .setDescription(`✏️ ${newMessage.author} edited a message in <#${newMessage.channelId}> · [Jump](${newMessage.url})`)
        .addFields(
          { name: "Before", value: oldMessage.partial ? "*(not cached)*" : clip(oldMessage.content) },
          { name: "After", value: clip(newMessage.content) }
        )
        .setFooter({ text: `Message ID: ${newMessage.id}` })
    );
  }
};
