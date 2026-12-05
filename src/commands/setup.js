const { MessageFlags, SlashCommandBuilder } = require("discord.js");
const config = require("../config");
const { isStaff } = require("../lib/permissions");
const verification = require("../lib/verification");
const roleMenu = require("../lib/roleMenu");
const mediaPurge = require("../lib/mediaPurge");
const introductions = require("../lib/introductions");

const INTRO_KINDS = Object.keys(introductions.KINDS); // dom, sub, switch

module.exports = {
  data: new SlashCommandBuilder()
    .setName("setup")
    .setDescription("Post one of the bot's panels (staff only).")
    .addSubcommand((s) => s.setName("verify").setDescription("Post the verification panel with the VERIFY button."))
    .addSubcommand((s) => s.setName("roles").setDescription("Post the main role menus."))
    .addSubcommand((s) => s.setName("kinky").setDescription("Post the kinky role menus in the kinky roles channel."))
    .addSubcommand((s) => s.setName("dom").setDescription("Post and pin the Dominant introduction template in its channel."))
    .addSubcommand((s) => s.setName("sub").setDescription("Post and pin the Submissive introduction template in its channel."))
    .addSubcommand((s) => s.setName("switch").setDescription("Post and pin the Switch introduction template in its channel."))
    .addSubcommand((s) =>
      s
        .setName("media")
        .setDescription("Post and pin the auto-delete notice in a media channel.")
        .addStringOption((o) =>
          o
            .setName("channel")
            .setDescription("Which media channel (defaults to the one you run this in)")
            .setRequired(false)
            .addChoices(...config.mediaChannels.map((c) => ({ name: `${c.minutes}-minute media`, value: c.channelId })))
        )
    ),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({ content: "Only staff can use this.", flags: MessageFlags.Ephemeral });
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const sub = interaction.options.getSubcommand();
    let channelId = sub === "kinky" ? config.channels.kinkyRoles : config.channels[sub];
    if (INTRO_KINDS.includes(sub)) channelId = introductions.KINDS[sub].channelId;
    if (sub === "media") {
      channelId = interaction.options.getString("channel") || interaction.channelId;
      if (!mediaPurge.isMediaChannel(channelId)) {
        return interaction.editReply("Pick a media channel in the `channel` option, or run this inside one of the media channels.");
      }
    }
    const channel = await interaction.client.channels.fetch(channelId).catch(() => null);
    if (!channel?.isTextBased()) return interaction.editReply("I can't find or see that channel. Check config.json and my permissions.");

    try {
      if (sub === "verify") {
        await channel.send(verification.buildPanel());
      } else if (sub === "roles") {
        for (const panel of roleMenu.buildPanels("main")) await channel.send(panel);
      } else if (sub === "kinky") {
        for (const panel of roleMenu.buildPanels("kinky")) await channel.send(panel);
      } else if (INTRO_KINDS.includes(sub)) {
        const msg = await channel.send(introductions.buildPanel(sub));
        await msg.pin().catch(async () => {
          await interaction.followUp({ content: "⚠️ Posted, but I couldn't pin it. Give me Pin Messages, then pin it by hand.", flags: MessageFlags.Ephemeral });
        });
      } else {
        const msg = await channel.send(mediaPurge.buildNotice(channelId));
        await msg.pin().catch(async () => {
          await interaction.followUp({
            content: "⚠️ Posted, but I couldn't pin it. Without a pin it will be deleted with everything else. Give me Pin Messages, then pin it by hand.",
            flags: MessageFlags.Ephemeral
          });
        });
      }
    } catch (err) {
      console.error(`/setup ${sub} failed:`, err);
      return interaction.editReply(`Couldn't post in ${channel}: ${err.message}`);
    }
    return interaction.editReply(`Posted in ${channel}.`);
  }
};
