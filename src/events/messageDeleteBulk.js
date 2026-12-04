const { COLORS, embed, clip } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { skipMessage } = require("../lib/messageLogGuard");

module.exports = {
  name: "messageDeleteBulk",
  async execute(messages, channel, client) {
    const kept = [...messages.values()].filter((m) => !skipMessage(m)).sort((a, b) => a.createdTimestamp - b.createdTimestamp);
    if (kept.length === 0) return;

    const lines = kept.map((m) =>
      m.partial || !m.author ? `• *(not cached)*` : `• **${m.author.tag}**: ${(m.content || "*(no text)*").replace(/\n/g, " ").slice(0, 150)}`
    );
    await sendLog(
      client,
      "serverLog",
      embed(COLORS.bad)
        .setDescription(`🧹 **${kept.length}** messages bulk-deleted in ${channel}\n\n${clip(lines.join("\n"), 3800)}`)
    );
  }
};
