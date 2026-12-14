const { COLORS, embed, clip } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { skipMessage, snapshot } = require("../lib/messageLogGuard");
const messageStore = require("../lib/messageStore");
const bump = require("../lib/bump");

module.exports = {
  name: "messageUpdate",
  async execute(oldMessage, newMessage, client) {
    const before = snapshot(oldMessage); // read before the store is overwritten
    if (newMessage.partial) newMessage = await newMessage.fetch().catch(() => null);
    if (!newMessage?.author) return;
    messageStore.save(newMessage);
    await bump.handleMessage(newMessage).catch((err) => console.error("Bump handling failed:", err.message));
    if (skipMessage(newMessage, { bot: newMessage.author.bot })) return;
    // Embeds loading or a pin also fire this event; only text edits count.
    if (before && before.content === newMessage.content) return;

    await sendLog(
      client,
      "serverLog",
      embed(COLORS.warn)
        .setAuthor({ name: newMessage.author.tag, iconURL: newMessage.author.displayAvatarURL() })
        .setDescription(`✏️ ${newMessage.author} edited a message in <#${newMessage.channelId}> · [Jump](${newMessage.url})`)
        .addFields(
          { name: "Before", value: before ? clip(before.content) : "*(sent before the bot was logging)*" },
          { name: "After", value: clip(newMessage.content) }
        )
        .setFooter({ text: `Message ID: ${newMessage.id}` })
    );
  }
};
