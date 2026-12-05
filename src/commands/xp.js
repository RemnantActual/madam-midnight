const { MessageFlags, SlashCommandBuilder } = require("discord.js");
const leveling = require("../lib/leveling");
const { isStaff } = require("../lib/permissions");
const { COLORS, embed } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");

const amountOpt = (o) => o.setName("amount").setDescription("How much XP").setRequired(true).setMinValue(1);
const userOpt = (o) => o.setName("user").setDescription("Which member").setRequired(true);

module.exports = {
  data: new SlashCommandBuilder()
    .setName("xp")
    .setDescription("Correct a member's XP (staff only).")
    .addSubcommand((s) => s.setName("give").setDescription("Add XP to a member.").addUserOption(userOpt).addIntegerOption(amountOpt))
    .addSubcommand((s) => s.setName("take").setDescription("Remove XP from a member.").addUserOption(userOpt).addIntegerOption(amountOpt)),

  async execute(interaction) {
    if (!isStaff(interaction.member)) return interaction.reply({ content: "Only staff can use this.", flags: MessageFlags.Ephemeral });
    const sub = interaction.options.getSubcommand();
    const user = interaction.options.getUser("user");
    const amount = interaction.options.getInteger("amount");
    const { xp, level } = leveling.adjustXp(user.id, sub === "give" ? amount : -amount);
    await sendLog(
      interaction.client,
      "serverLog",
      embed(COLORS.info).setDescription(`✨ ${interaction.user} ${sub === "give" ? "gave" : "took"} ${amount} XP ${sub === "give" ? "to" : "from"} ${user}. Now level ${level} (${Math.floor(xp)} XP).`)
    );
    return interaction.reply({ content: `${user} is now level **${level}** with **${Math.floor(xp)}** XP.`, flags: MessageFlags.Ephemeral });
  }
};
