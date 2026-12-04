const { AuditLogEvent } = require("discord.js");
const { COLORS, embed } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { findRecent } = require("../lib/auditLookup");

module.exports = {
  name: "roleCreate",
  async execute(role, client) {
    if (role.managed) return; // bot/integration roles
    const entry = await findRecent(role.guild, AuditLogEvent.RoleCreate, (e) => e.target?.id === role.id);
    const e = embed(COLORS.ok).setDescription(`🏷️ **Role ${role} has been created.**`).setFooter({ text: `Role ID: ${role.id}` });
    if (entry) e.addFields({ name: "By", value: `${entry.executor}`, inline: true });
    await sendLog(client, "serverLog", e);
  }
};
