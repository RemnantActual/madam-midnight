const { MessageFlags, SlashCommandBuilder } = require("discord.js");
const checkins = require("../lib/checkins");
const { isStaff } = require("../lib/permissions");

module.exports = {
  data: new SlashCommandBuilder().setName("checkins").setDescription("Check-in panel: windows, history and pokes (staff only)."),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({ content: "Only staff can use this.", flags: MessageFlags.Ephemeral });
    }
    return interaction.reply(checkins.buildPanel());
  }
};
