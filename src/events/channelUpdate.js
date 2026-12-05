const { AuditLogEvent } = require("discord.js");
const { COLORS, embed, clip } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { findRecent } = require("../lib/auditLookup");
const { overwriteChanges, channelPropertyChanges } = require("../lib/changeFormat");
const tempVoice = require("../lib/tempVoice");

const AUDIT_TYPES = [
  AuditLogEvent.ChannelOverwriteUpdate,
  AuditLogEvent.ChannelOverwriteCreate,
  AuditLogEvent.ChannelOverwriteDelete,
  AuditLogEvent.ChannelUpdate
];

module.exports = {
  name: "channelUpdate",
  async execute(oldChannel, newChannel, client) {
    if (!newChannel.guild) return;
    if (tempVoice.isTempChannel(newChannel.id)) return; // owner controls (lock, permit, rename) would flood the log
    const props = channelPropertyChanges(oldChannel, newChannel);
    const perms = overwriteChanges(oldChannel, newChannel);
    if (!props.length && !perms.length) return; // position-only moves etc.

    let entry = null;
    for (const type of AUDIT_TYPES) {
      entry = await findRecent(newChannel.guild, type, (e) => e.target?.id === newChannel.id, 10000);
      if (entry) break;
    }

    const e = embed(COLORS.warn)
      .setDescription(clip([`**Channel ${newChannel} has been updated.**`, props.join("\n"), ...perms].filter(Boolean).join("\n\n"), 4000))
      .setFooter({ text: `Channel ID: ${newChannel.id}` });
    if (entry) e.addFields({ name: "By", value: `${entry.executor}`, inline: true });
    await sendLog(client, "serverLog", e);
  }
};
