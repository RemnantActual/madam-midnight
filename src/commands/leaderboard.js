const { SlashCommandBuilder } = require("discord.js");
const leveling = require("../lib/leveling");
const economy = require("../lib/economy");
const { respond } = require("../lib/botChannel");
const { COLORS, embed } = require("../lib/embeds");

const MEDALS = ["🥇", "🥈", "🥉"];

module.exports = {
  data: new SlashCommandBuilder()
    .setName("leaderboard")
    .setDescription("Top members by XP or Tributes.")
    .addStringOption((o) =>
      o
        .setName("type")
        .setDescription("What to rank by (default XP)")
        .setRequired(false)
        .addChoices({ name: "XP", value: "xp" }, { name: economy.NAME, value: "tributes" })
    ),

  async execute(interaction) {
    const type = interaction.options.getString("type") || "xp";
    const rows =
      type === "xp"
        ? leveling.leaderboard(10).map((r) => `<@${r.user_id}> · Level **${r.level}** (${Math.floor(r.xp).toLocaleString("en-US")} XP)`)
        : economy.top(10).map((r) => `<@${r.user_id}> · ${economy.format(r.balance)}`);
    const text = rows.length ? rows.map((line, i) => `${MEDALS[i] || `**${i + 1}.**`} ${line}`).join("\n") : "Nobody here yet.";
    return respond(interaction, {
      embeds: [embed(COLORS.brand).setTitle(type === "xp" ? "XP Leaderboard" : `${economy.NAME} Leaderboard`).setDescription(text)],
      allowedMentions: { parse: [] }
    });
  }
};
