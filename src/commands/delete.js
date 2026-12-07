const { SlashCommandBuilder } = require("discord.js");
const memberPurge = require("../lib/memberPurge");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("delete")
    .setDescription("Permanently delete every message a member has posted (Owner and Manager only).")
    .addUserOption((o) => o.setName("user").setDescription("Whose messages (paste a user ID if they already left)").setRequired(true)),

  execute: (interaction) => memberPurge.confirm(interaction)
};
