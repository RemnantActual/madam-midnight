const { AuditLogEvent } = require("discord.js");
const { COLORS, embed } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { findRecent } = require("../lib/auditLookup");

module.exports = {
  name: "roleDelete",
  async execute(role, client) {
    if (role.managed) return;
    const entry = await findRecent(role.guild, AuditLogEvent.RoleDelete, (e) => e.target?.id === role.id);
    const e = embed(COLORS.bad).setDescription(`🗑️ **Role @${role.name} has been deleted.**`).setFooter({ text: `Role ID: ${role.id}` });
    if (entry) e.addFields({ name: "By", value: `${entry.executor}`, inline: true });
    await sendLog(client, "serverLog", e);
  }
};
