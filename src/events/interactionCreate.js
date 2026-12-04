const { MessageFlags } = require("discord.js");
const verification = require("../lib/verification");
const roleMenu = require("../lib/roleMenu");
const support = require("../lib/support");

module.exports = {
  name: "interactionCreate",
  async execute(interaction) {
    try {
      if (interaction.isChatInputCommand()) {
        const command = interaction.client.commands.get(interaction.commandName);
        if (command) return await command.execute(interaction);
        return;
      }
      if (interaction.isButton() && interaction.customId.startsWith("ver:")) return await verification.handleButton(interaction);
      if (interaction.isButton() && interaction.customId.startsWith("sup:")) return await support.handleButton(interaction);
      if (interaction.isModalSubmit() && interaction.customId.startsWith("ver:")) return await verification.handleModal(interaction);
      if (interaction.isStringSelectMenu() && interaction.customId.startsWith(roleMenu.PREFIX)) return await roleMenu.handleSelect(interaction);
    } catch (err) {
      // Every dispatch above is "return await" so async errors land here
      // instead of leaving the user with "The application did not respond".
      console.error("Interaction handler error:", err);
      const errorReply = { content: "Something went wrong. Please try again or contact staff.", flags: MessageFlags.Ephemeral };
      if (interaction.replied || interaction.deferred) await interaction.followUp(errorReply).catch(() => {});
      else await interaction.reply(errorReply).catch(() => {});
    }
  }
};
