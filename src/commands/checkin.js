const { MessageFlags, SlashCommandBuilder } = require("discord.js");
const checkins = require("../lib/checkins");

module.exports = {
  data: new SlashCommandBuilder().setName("checkin").setDescription("Let staff know you're okay."),

  async execute(interaction) {
    // interaction.member carries live roles; the modal must be the first response.
    if (!checkins.appliesTo(interaction.member)) {
      return interaction.reply({ content: "Check-ins are for Verified members.", flags: MessageFlags.Ephemeral });
    }
    return interaction.showModal(checkins.buildModal());
  }
};
