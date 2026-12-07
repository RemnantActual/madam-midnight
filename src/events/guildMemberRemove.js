const { AuditLogEvent } = require("discord.js");
const { COLORS, embed, clip } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const { findRecent } = require("../lib/auditLookup");
const verification = require("../lib/verification");
const memberPurge = require("../lib/memberPurge");

module.exports = {
  name: "guildMemberRemove",
  async execute(member, client) {
    memberPurge.onLeave(member);
    await verification.onMemberLeave(client, member.id).catch((err) => console.error("Ticket close on leave failed:", err));

    // A ban is logged by guildBanAdd; only tell a kick from a plain leave here.
    const kick = await findRecent(member.guild, AuditLogEvent.MemberKick, (e) => e.target?.id === member.id);
    const roles = member.partial
      ? "*(unknown, not cached)*"
      : member.roles.cache.filter((r) => r.id !== member.guild.id).map((r) => `${r}`).join(" ") || "*(none)*";
    const joined = member.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:R>` : "unknown";

    const e = embed(kick ? COLORS.bad : COLORS.muted)
      .setAuthor({ name: kick ? "Member kicked" : "Member left", iconURL: member.user.displayAvatarURL() })
      .setDescription(`${member.user} ${member.user.tag}`)
      .addFields({ name: "Joined", value: joined, inline: true }, { name: "Roles", value: clip(roles) })
      .setFooter({ text: `ID: ${member.id}` });
    if (kick) {
      e.addFields({ name: "Kicked by", value: `${kick.executor}`, inline: true });
      if (kick.reason) e.addFields({ name: "Reason", value: clip(kick.reason) });
    }
    await sendLog(client, "serverLog", e);
  }
};
