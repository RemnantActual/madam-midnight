const { AuditLogEvent } = require("discord.js");
const { COLORS, embed, clip } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { findRecent } = require("../lib/auditLookup");
const { rolePropertyChanges } = require("../lib/changeFormat");

module.exports = {
  name: "roleUpdate",
  async execute(oldRole, newRole, client) {
    const changes = rolePropertyChanges(oldRole, newRole);
    if (!changes.length) return; // position-only moves
    const entry = await findRecent(newRole.guild, AuditLogEvent.RoleUpdate, (e) => e.target?.id === newRole.id, 10000);
    const e = embed(COLORS.warn)
      .setDescription(clip([`**Role ${newRole} has been updated.**`, changes.join("\n")].join("\n\n"), 4000))
      .setFooter({ text: `Role ID: ${newRole.id}` });
    if (entry) e.addFields({ name: "By", value: `${entry.executor}`, inline: true });
    await sendLog(client, "serverLog", e);
  }
};
