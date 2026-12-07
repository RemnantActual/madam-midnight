const { SlashCommandBuilder } = require("discord.js");
const leveling = require("../lib/leveling");
const economy = require("../lib/economy");
const { respond } = require("../lib/botChannel");
const { COLORS, embed } = require("../lib/embeds");

function bar(done, total, width = 16) {
  const filled = Math.max(0, Math.min(width, Math.round((done / total) * width)));
  return "▰".repeat(filled) + "▱".repeat(width - filled);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName("rank")
    .setDescription("Show your level, XP and Tributes (or another member's).")
    .addUserOption((o) => o.setName("user").setDescription("Whose rank to show").setRequired(false)),

  async execute(interaction) {
    const user = interaction.options.getUser("user") || interaction.user;
    const r = leveling.rank(user.id);
    const lines = [
      `**Level ${r.level}**${r.position ? ` · #${r.position} on the server` : ""}`,
      `${bar(r.intoLevel, r.needed)} ${r.intoLevel.toLocaleString("en-US")} / ${r.needed.toLocaleString("en-US")} XP to level ${r.level + 1}`,
      `Total XP: **${r.xp.toLocaleString("en-US")}**`,
      `Wallet: ${economy.format(economy.balance(user.id))}`
    ];
    if (r.decaying) lines.push("⚠️ XP is decaying from inactivity. Chat or join voice to stop it.");
    else if (r.decayStartsAt) lines.push(`XP starts to decay <t:${Math.floor(r.decayStartsAt / 1000)}:R> without activity.`);

    return respond(interaction, {
      embeds: [embed(COLORS.brand).setAuthor({ name: user.displayName || user.username, iconURL: user.displayAvatarURL() }).setDescription(lines.join("\n"))],
      allowedMentions: { parse: [] }
    });
  }
};
