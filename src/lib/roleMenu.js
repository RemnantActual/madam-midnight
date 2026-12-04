const { ActionRowBuilder, MessageFlags, StringSelectMenuBuilder } = require("discord.js");
const config = require("../config");
const { COLORS, embed } = require("./embeds");

const PREFIX = "roles:"; // roles:<section key from config.roleMenus>

// Sections in config order, except Dynamic Role always comes last.
function sections() {
  return Object.entries(config.roleMenus).sort(([a], [b]) => (a === "dynamic") - (b === "dynamic"));
}

function buildRows() {
  return sections().map(([key, section]) =>
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`${PREFIX}${key}`)
        .setPlaceholder(section.placeholder || section.title)
        .setMinValues(0) // clearing the choice removes the role
        .setMaxValues(1)
        .addOptions(section.options.map((o) => ({ label: o.label, value: o.roleId })))
    )
  );
}

function buildPanel() {
  const e = embed(COLORS.brand)
    .setTitle("🎭 Choose Your Roles")
    .setDescription("Pick **one** option from each menu. Picking another option swaps it; clearing a menu removes the role.")
    .addFields(
      sections().map(([, section]) => ({
        name: section.title,
        value: section.options.map((o) => `<@&${o.roleId}>`).join("\n"),
        inline: true
      }))
    );
  return { embeds: [e], components: buildRows(), allowedMentions: { parse: [] } };
}

async function handleSelect(interaction) {
  const key = interaction.customId.slice(PREFIX.length);
  const section = config.roleMenus[key];
  if (!section) return;

  const member = interaction.member;
  if (!member.roles.cache.has(config.roles.verified)) {
    return interaction.reply({ content: "You need to be verified before picking roles.", flags: MessageFlags.Ephemeral });
  }

  const sectionRoleIds = section.options.map((o) => o.roleId);
  const chosen = interaction.values[0] && sectionRoleIds.includes(interaction.values[0]) ? interaction.values[0] : null;
  const toRemove = sectionRoleIds.filter((id) => id !== chosen && member.roles.cache.has(id));
  const toAdd = chosen && !member.roles.cache.has(chosen) ? [chosen] : [];

  // Reset the menu in the clicker's view so the same option can be picked again later.
  await interaction.update({ components: buildRows() });

  try {
    if (toRemove.length) await member.roles.remove(toRemove, `Role menu: ${section.title}`);
    if (toAdd.length) await member.roles.add(toAdd, `Role menu: ${section.title}`);
  } catch (err) {
    console.error("Role menu error:", err);
    return interaction.followUp({ content: "I couldn't update your roles. Please tell a staff member.", flags: MessageFlags.Ephemeral });
  }

  const content = chosen
    ? `**${section.title}** set to <@&${chosen}>.`
    : `**${section.title}** cleared.`;
  return interaction.followUp({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

module.exports = { PREFIX, buildPanel, handleSelect };
