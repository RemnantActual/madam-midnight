const { COLORS, embed, clip } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { skipMessage, snapshot } = require("../lib/messageLogGuard");
const messageStore = require("../lib/messageStore");
const gallery = require("../lib/gallery");

module.exports = {
  name: "messageDeleteBulk",
  async execute(messages, channel, client) {
    const lines = [];
    const sorted = [...messages.values()].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
    for (const m of sorted) {
      const snap = snapshot(m);
      messageStore.remove(m.id);
      if (skipMessage(m, snap)) continue;
      lines.push(
        snap
          ? `• **${snap.authorTag}**: ${(snap.content || (snap.attachments ? `[${snap.attachments}]` : "*(no text)*")).replace(/\n/g, " ").slice(0, 150)}`
          : "• *(content unknown)*"
      );
    }
    for (const m of sorted) await gallery.onPostDeleted(client, m);
    if (lines.length === 0) return;

    await sendLog(
      client,
      "serverLog",
      embed(COLORS.bad).setDescription(`🧹 **${lines.length}** messages bulk-deleted in ${channel}\n\n${clip(lines.join("\n"), 3800)}`)
    );
  }
};
