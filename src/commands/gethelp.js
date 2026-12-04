const { SlashCommandBuilder } = require("discord.js");
const support = require("../lib/support");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("gethelp")
    .setDescription("Open a private support ticket with staff.")
    .addStringOption((o) => o.setName("topic").setDescription("What do you need help with?").setMaxLength(500).setRequired(false)),
  async execute(interaction) {
    return support.open(interaction);
  }
};
