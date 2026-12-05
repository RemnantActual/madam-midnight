const { SlashCommandBuilder } = require("discord.js");
const config = require("../config");
const economy = require("../lib/economy");
const gambling = require("../lib/gambling");

const G = config.gambling;
const betOption = (o) =>
  o
    .setName("bet")
    .setDescription(`How many ${economy.NAME} (${G.minBet.toLocaleString("en-US")}–${G.maxBet.toLocaleString("en-US")})`)
    .setRequired(true)
    .setMinValue(G.minBet)
    .setMaxValue(G.maxBet);

module.exports = {
  data: new SlashCommandBuilder()
    .setName("gamble")
    .setDescription(`Bet your ${economy.NAME} against the house.`)
    .addSubcommand((s) =>
      s
        .setName("coinflip")
        .setDescription("Call it. Win pays 2×.")
        .addStringOption((o) =>
          o.setName("call").setDescription("Heads or tails").setRequired(true).addChoices({ name: "Heads", value: "heads" }, { name: "Tails", value: "tails" })
        )
        .addIntegerOption(betOption)
    )
    .addSubcommand((s) => s.setName("dice").setDescription("Roll 1–100. 60+ pays 2×, 90+ pays 3×, 99+ pays 5×.").addIntegerOption(betOption))
    .addSubcommand((s) => s.setName("slots").setDescription("Spin three reels. Any pair pays 1.5×, three 7s pay 250×.").addIntegerOption(betOption))
    .addSubcommand((s) => s.setName("blackjack").setDescription("Beat the dealer to 21. Blackjack pays 3:2.").addIntegerOption(betOption)),

  async execute(interaction) {
    const game = interaction.options.getSubcommand();
    const bet = interaction.options.getInteger("bet");
    return gambling.start(interaction, game, bet, { call: interaction.options.getString("call") });
  }
};
