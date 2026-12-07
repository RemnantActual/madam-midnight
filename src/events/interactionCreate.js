const { MessageFlags } = require("discord.js");
const verification = require("../lib/verification");
const roleMenu = require("../lib/roleMenu");
const support = require("../lib/support");
const introductions = require("../lib/introductions");
const auctions = require("../lib/auctions");
const customRoles = require("../lib/customRoles");
const gambling = require("../lib/gambling");
const checkins = require("../lib/checkins");
const tempVoice = require("../lib/tempVoice");
const gallery = require("../lib/gallery");
const memberPurge = require("../lib/memberPurge");
const setup = require("../commands/setup");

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
      if (interaction.isButton() && interaction.customId.startsWith("intro:")) return await introductions.handleButton(interaction);
      if (interaction.isButton() && interaction.customId.startsWith("auc:")) return await auctions.handleButton(interaction);
      if (interaction.isButton() && interaction.customId.startsWith("crole:")) return await customRoles.handleButton(interaction);
      if (interaction.isButton() && interaction.customId.startsWith("gmb:")) return await gambling.handleButton(interaction);
      if (interaction.isButton() && interaction.customId === gallery.WHERE_ID) return await gallery.handleButton(interaction);
      if (interaction.isButton() && interaction.customId.startsWith("purge:")) return await memberPurge.handleButton(interaction);
      if (interaction.isButton() && interaction.customId.startsWith("tvc:")) return await tempVoice.handleButton(interaction);
      if (interaction.isUserSelectMenu() && interaction.customId.startsWith("tvc:")) return await tempVoice.handleSelect(interaction);
      if (interaction.isModalSubmit() && interaction.customId.startsWith("tvc:")) return await tempVoice.handleModal(interaction);
      if (interaction.isButton() && interaction.customId.startsWith("chk:")) return await checkins.handleButton(interaction);
      if (interaction.isUserSelectMenu() && interaction.customId.startsWith("chk:")) return await checkins.handleSelect(interaction);
      if (interaction.isModalSubmit() && interaction.customId.startsWith("chk:")) return await checkins.handleModal(interaction);
      if (interaction.isStringSelectMenu() && interaction.customId.startsWith("setup:")) return await setup.handleSelect(interaction);
      if (interaction.isModalSubmit() && interaction.customId.startsWith("ver:")) return await verification.handleModal(interaction);
      if (interaction.isModalSubmit() && interaction.customId.startsWith("auc:")) return await auctions.handleModal(interaction);
      if (interaction.isModalSubmit() && interaction.customId.startsWith("crole:")) return await customRoles.handleModal(interaction);
      if (interaction.isStringSelectMenu() && roleMenu.isRoleMenu(interaction.customId)) return await roleMenu.handleSelect(interaction);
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
