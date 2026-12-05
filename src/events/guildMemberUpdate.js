const { AuditLogEvent } = require("discord.js");
const { COLORS, embed, clip } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { findRecent } = require("../lib/auditLookup");
const config = require("../config");
const roleMenu = require("../lib/roleMenu");
const startingBalance = require("../lib/startingBalance");

module.exports = {
  name: "guildMemberUpdate",
  async execute(oldMember, newMember, client) {
    // Dynamic Role changed: drop type roles that no longer match.
    const dynamicIds = Object.values(config.dynamicKeys);
    if (oldMember.partial || dynamicIds.some((id) => oldMember.roles.cache.has(id) !== newMember.roles.cache.has(id))) {
      await roleMenu.removeMismatched(newMember).catch((err) => console.error("Type-role cleanup failed:", err.message));
    }

    if (oldMember.partial) return; // no "before" to compare against

    const added = newMember.roles.cache.filter((r) => !oldMember.roles.cache.has(r.id));
    const removed = oldMember.roles.cache.filter((r) => !newMember.roles.cache.has(r.id));
    if (added.has(config.roles.verified) && !newMember.user.bot) {
      try {
        startingBalance.grant(newMember.id);
      } catch (err) {
        console.error("Starting balance failed:", err.message);
      }
    }
    const nickChanged = oldMember.nickname !== newMember.nickname;
    if (!added.size && !removed.size && !nickChanged) return;

    const user = newMember.user;
    const e = embed(COLORS.info)
      .setAuthor({ name: user.tag, iconURL: user.displayAvatarURL() })
      .setDescription(`👤 ${user} was updated`)
      .setFooter({ text: `ID: ${user.id}` });
    if (added.size) e.addFields({ name: "Roles added", value: clip(added.map((r) => `${r}`).join(" ")) });
    if (removed.size) e.addFields({ name: "Roles removed", value: clip(removed.map((r) => `${r}`).join(" ")) });
    if (nickChanged) {
      e.addFields({ name: "Nickname", value: `${oldMember.nickname || "*(none)*"} → ${newMember.nickname || "*(none)*"}` });
    }

    const type = added.size || removed.size ? AuditLogEvent.MemberRoleUpdate : AuditLogEvent.MemberUpdate;
    const entry = await findRecent(newMember.guild, type, (en) => en.target?.id === user.id, 10000);
    if (entry && entry.executor?.id !== user.id) e.addFields({ name: "By", value: `${entry.executor}`, inline: true });

    await sendLog(client, "serverLog", e);
  }
};
