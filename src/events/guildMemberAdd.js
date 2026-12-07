const config = require("../config");
const { COLORS, embed } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const memberPurge = require("../lib/memberPurge");

module.exports = {
  name: "guildMemberAdd",
  async execute(member, client) {
    memberPurge.onJoin(member);
    await member.roles
      .add([config.roles.unverified, config.roles.dividerVerification], "New member: awaiting verification")
      .catch((err) => console.error("Could not give join roles:", err.message));

    const created = Math.floor(member.user.createdTimestamp / 1000);
    const ageDays = Math.floor((Date.now() - member.user.createdTimestamp) / 86400000);
    await sendLog(
      client,
      "serverLog",
      embed(COLORS.ok)
        .setAuthor({ name: "Member joined", iconURL: member.user.displayAvatarURL() })
        .setDescription(`${member} ${member.user.tag}`)
        .addFields(
          { name: "Account created", value: `<t:${created}:f> (<t:${created}:R>)${ageDays < 7 ? " ⚠️ new account" : ""}` },
          { name: "Member count", value: `${member.guild.memberCount}`, inline: true }
        )
        .setFooter({ text: `ID: ${member.id}` })
    );
  }
};
