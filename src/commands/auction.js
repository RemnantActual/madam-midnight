const { ChannelType, MessageFlags, SlashCommandBuilder } = require("discord.js");
const config = require("../config");
const auctions = require("../lib/auctions");
const economy = require("../lib/economy");
const { isStaff } = require("../lib/permissions");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("auction")
    .setDescription(`Run ${economy.NAME} auctions (staff only).`)
    .addSubcommand((s) =>
      s
        .setName("start")
        .setDescription("Start a timed auction.")
        .addStringOption((o) => o.setName("item").setDescription("What's being auctioned").setRequired(true).setMaxLength(200))
        .addIntegerOption((o) => o.setName("starting_bid").setDescription(`Lowest first bid (at least ${(config.auctions.minStartingBid || 1).toLocaleString("en-US")})`).setRequired(true).setMinValue(config.auctions.minStartingBid || 1))
        .addIntegerOption((o) => o.setName("duration_minutes").setDescription("How long it runs").setRequired(true).setMinValue(1).setMaxValue(60 * 24 * 14))
        .addIntegerOption((o) => o.setName("increment").setDescription(`Minimum raise per bid (default ${config.auctions.defaultIncrement})`).setRequired(false).setMinValue(1))
        .addStringOption((o) => o.setName("description").setDescription("Details about the item").setRequired(false).setMaxLength(1500))
        .addAttachmentOption((o) => o.setName("image").setDescription("A picture of the item").setRequired(false))
        .addChannelOption((o) =>
          o
            .setName("channel")
            .setDescription("Where to post it (default: auctions channel, or here)")
            .setRequired(false)
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        )
    )
    .addSubcommand((s) =>
      s
        .setName("cancel")
        .setDescription("Cancel an open auction and refund the top bid.")
        .addIntegerOption((o) => o.setName("id").setDescription("Auction number").setRequired(true).setMinValue(1))
    ),

  async execute(interaction) {
    if (!isStaff(interaction.member)) return interaction.reply({ content: "Only staff can use this.", flags: MessageFlags.Ephemeral });
    const sub = interaction.options.getSubcommand();

    if (sub === "cancel") {
      const a = await auctions.cancel(interaction.client, interaction.options.getInteger("id"), interaction.user);
      return interaction.reply({ content: a ? `Cancelled auction #${a.id}.` : "No open auction with that number.", flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const channelId = interaction.options.getChannel("channel")?.id || config.auctions.channel || interaction.channelId;
    const channel = await interaction.client.channels.fetch(channelId).catch(() => null);
    if (!channel?.isTextBased()) return interaction.editReply("I can't find or post in that channel.");

    const image = interaction.options.getAttachment("image");
    if (image && !image.contentType?.startsWith("image/")) return interaction.editReply("The image option must be a picture.");

    try {
      const a = await auctions.create(interaction.client, {
        channel,
        item: interaction.options.getString("item"),
        description: interaction.options.getString("description"),
        image,
        startBid: interaction.options.getInteger("starting_bid"),
        increment: interaction.options.getInteger("increment") || config.auctions.defaultIncrement,
        durationMinutes: interaction.options.getInteger("duration_minutes"),
        createdBy: interaction.user.id
      });
      return interaction.editReply(`Auction #${a.id} is live in ${channel}.`);
    } catch (err) {
      console.error("/auction start failed:", err);
      return interaction.editReply(`Couldn't post in ${channel}: ${err.message}`);
    }
  }
};
