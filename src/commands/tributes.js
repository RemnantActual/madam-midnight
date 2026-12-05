const { ChannelType, MessageFlags, SlashCommandBuilder } = require("discord.js");
const economy = require("../lib/economy");
const { isStaff } = require("../lib/permissions");
const { COLORS, embed } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");

const N = economy.NAME;

module.exports = {
  data: new SlashCommandBuilder()
    .setName("tributes")
    .setDescription(`Check or manage ${N}.`)
    .addSubcommand((s) =>
      s
        .setName("balance")
        .setDescription(`Show your ${N} (or another member's).`)
        .addUserOption((o) => o.setName("user").setDescription("Whose balance").setRequired(false))
    )
    .addSubcommand((s) =>
      s
        .setName("give")
        .setDescription(`Give ${N} to a member (staff only).`)
        .addUserOption((o) => o.setName("user").setDescription("Who gets them").setRequired(true))
        .addIntegerOption((o) => o.setName("amount").setDescription("How many").setRequired(true).setMinValue(1))
        .addStringOption((o) => o.setName("reason").setDescription("Why").setRequired(true).setMaxLength(200))
    )
    .addSubcommand((s) =>
      s
        .setName("take")
        .setDescription(`Take ${N} from a member (staff only).`)
        .addUserOption((o) => o.setName("user").setDescription("From whom").setRequired(true))
        .addIntegerOption((o) => o.setName("amount").setDescription("How many").setRequired(true).setMinValue(1))
        .addStringOption((o) => o.setName("reason").setDescription("Why").setRequired(true).setMaxLength(200))
    )
    .addSubcommand((s) =>
      s
        .setName("event")
        .setDescription(`Pay event participants (staff only).`)
        .addIntegerOption((o) => o.setName("amount").setDescription("How many each").setRequired(true).setMinValue(1))
        .addStringOption((o) => o.setName("reason").setDescription("Which event").setRequired(true).setMaxLength(200))
        .addStringOption((o) => o.setName("users").setDescription("Mention everyone who took part").setRequired(false))
        .addChannelOption((o) =>
          o
            .setName("voice_channel")
            .setDescription("Also pay everyone currently in this voice channel")
            .setRequired(false)
            .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)
        )
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === "balance") {
      const user = interaction.options.getUser("user") || interaction.user;
      return interaction.reply({ content: `${user} has ${economy.format(economy.balance(user.id))}.`, allowedMentions: { parse: [] } });
    }

    if (!isStaff(interaction.member)) {
      return interaction.reply({ content: "Only staff can use this.", flags: MessageFlags.Ephemeral });
    }
    const amount = interaction.options.getInteger("amount");
    const reason = interaction.options.getString("reason");
    const actor = interaction.user;

    if (sub === "give") {
      const user = interaction.options.getUser("user");
      if (user.bot) return interaction.reply({ content: "Bots don't have wallets.", flags: MessageFlags.Ephemeral });
      const after = economy.add(user.id, amount, `Staff grant: ${reason}`, actor.id);
      await sendLog(interaction.client, "serverLog", embed(COLORS.ok).setDescription(`🪙 ${actor} gave ${economy.format(amount)} to ${user}: ${reason}`));
      return interaction.reply({ content: `Gave ${economy.format(amount)} to ${user}. They now have ${economy.format(after)}.`, allowedMentions: { users: [user.id] } });
    }

    if (sub === "take") {
      const user = interaction.options.getUser("user");
      const taken = economy.take(user.id, amount, `Staff removal: ${reason}`, actor.id);
      await sendLog(interaction.client, "serverLog", embed(COLORS.warn).setDescription(`🪙 ${actor} took ${economy.format(taken)} from ${user}: ${reason}`));
      return interaction.reply({
        content: `Took ${economy.format(taken)} from ${user}. They now have ${economy.format(economy.balance(user.id))}.`,
        flags: MessageFlags.Ephemeral
      });
    }

    // event
    const ids = new Set();
    const mentions = interaction.options.getString("users") || "";
    for (const m of mentions.matchAll(/<@!?(\d+)>/g)) ids.add(m[1]);
    const voice = interaction.options.getChannel("voice_channel");
    if (voice) for (const [id, member] of voice.members) if (!member.user.bot) ids.add(id);
    if (ids.size === 0) return interaction.reply({ content: "Mention some members or pick a voice channel with people in it.", flags: MessageFlags.Ephemeral });

    const paid = [];
    for (const id of ids) {
      const user = await interaction.client.users.fetch(id).catch(() => null);
      if (!user || user.bot) continue;
      economy.add(id, amount, `Event: ${reason}`, actor.id);
      paid.push(id);
    }
    await sendLog(
      interaction.client,
      "serverLog",
      embed(COLORS.ok).setDescription(`🪙 ${actor} paid ${economy.format(amount)} each to ${paid.length} member(s) for **${reason}**:\n${paid.map((id) => `<@${id}>`).join(" ")}`)
    );
    return interaction.reply({
      content: `🎟️ **${reason}**: paid ${economy.format(amount)} each to ${paid.map((id) => `<@${id}>`).join(" ")}`,
      allowedMentions: { users: paid }
    });
  }
};
