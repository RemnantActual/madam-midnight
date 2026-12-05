const { MessageFlags, SlashCommandBuilder } = require("discord.js");
const config = require("../config");
const customRoles = require("../lib/customRoles");
const economy = require("../lib/economy");
const { isStaff } = require("../lib/permissions");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("customrole")
    .setDescription(`Buy your own role with ${economy.NAME}.`)
    .addSubcommand((s) =>
      s
        .setName("request")
        .setDescription(`Request a personal role (${config.customRoles.price} ${economy.NAME}, staff approve it).`)
        .addStringOption((o) => o.setName("name").setDescription("Role name").setRequired(true).setMaxLength(100))
        .addStringOption((o) => o.setName("color").setDescription("Hex colour, like #ff66aa").setRequired(true).setMaxLength(7))
    )
    .addSubcommand((s) =>
      s
        .setName("edit")
        .setDescription(`Change your role's name or colour (${config.customRoles.editPrice} ${economy.NAME}, staff approve it).`)
        .addStringOption((o) => o.setName("name").setDescription("New name").setRequired(false).setMaxLength(100))
        .addStringOption((o) => o.setName("color").setDescription("New hex colour, like #ff66aa").setRequired(false).setMaxLength(7))
    )
    .addSubcommand((s) =>
      s
        .setName("remove")
        .setDescription("Delete a member's custom role (staff only, no refund).")
        .addUserOption((o) => o.setName("user").setDescription("Whose role").setRequired(true))
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === "remove") {
      if (!isStaff(interaction.member)) return interaction.reply({ content: "Only staff can use this.", flags: MessageFlags.Ephemeral });
      const user = interaction.options.getUser("user");
      const removed = await customRoles.remove(interaction.guild, user.id, interaction.user);
      return interaction.reply({ content: removed ? `Removed ${user}'s custom role.` : `${user} has no custom role.`, flags: MessageFlags.Ephemeral });
    }

    const name = interaction.options.getString("name");
    const rawColor = interaction.options.getString("color");
    const color = rawColor ? customRoles.parseColor(rawColor) : null;
    if (rawColor && color === null) return interaction.reply({ content: "That colour isn't a hex code. Try something like `#ff66aa`.", flags: MessageFlags.Ephemeral });
    if (sub === "edit" && !name && !rawColor) return interaction.reply({ content: "Give a new name, a new colour, or both.", flags: MessageFlags.Ephemeral });

    return customRoles.request(interaction, sub === "request" ? "new" : "edit", { name, color });
  }
};
