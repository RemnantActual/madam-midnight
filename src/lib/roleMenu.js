const { ActionRowBuilder, MessageFlags, StringSelectMenuBuilder } = require("discord.js");
const config = require("../config");
const { COLORS, embed, clip } = require("./embeds");

const PREFIX = "roles:"; // roles:<section key from config.roleMenus>
const ROWS_PER_MESSAGE = 5; // Discord's limit on component rows per message

// Sections in config order, skipping any with no options yet; Dynamic Role
// always comes last.
function sections() {
  return Object.entries(config.roleMenus)
    .filter(([, s]) => s.options.length > 0)
    .sort(([a], [b]) => (a === "dynamic") - (b === "dynamic"));
}

function menuRow(key, section) {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`${PREFIX}${key}`)
      .setPlaceholder(section.placeholder || section.title)
      .setMinValues(0) // clearing the choice removes the role(s)
      .setMaxValues(section.multi ? section.options.length : 1)
      .addOptions(section.options.map((o) => ({ label: o.label, value: o.roleId })))
  );
}

// One message per 5 menus. The first carries the embed.
function buildPanels() {
  const all = sections();
  const e = embed(COLORS.brand)
    .setTitle("🎭 Choose Your Roles")
    .setDescription(
      "Pick **one** option from each menu (Pings lets you pick several). Picking again replaces your choice; clearing a menu removes the role."
    )
    .addFields(
      all.map(([, s]) => ({ name: s.title, value: clip(s.options.map((o) => `<@&${o.roleId}>`).join("\n")), inline: true }))
    );

  const panels = [];
  for (let i = 0; i < all.length; i += ROWS_PER_MESSAGE) {
    const rows = all.slice(i, i + ROWS_PER_MESSAGE).map(([key, s]) => menuRow(key, s));
    panels.push({ ...(i === 0 ? { embeds: [e] } : {}), components: rows, allowedMentions: { parse: [] } });
  }
  return panels;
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
  const chosen = interaction.values.filter((v) => sectionRoleIds.includes(v));
  const toRemove = sectionRoleIds.filter((id) => !chosen.includes(id) && member.roles.cache.has(id));
  const toAdd = chosen.filter((id) => !member.roles.cache.has(id));

  // Reset the menus in the clicker's view by rebuilding this message's own
  // rows, so the same option can be picked again later.
  const rows = interaction.message.components
    .map((row) => row.components[0]?.customId?.slice(PREFIX.length))
    .filter((k) => config.roleMenus[k])
    .map((k) => menuRow(k, config.roleMenus[k]));
  await interaction.update({ components: rows });

  try {
    if (toRemove.length) await member.roles.remove(toRemove, `Role menu: ${section.title}`);
    if (toAdd.length) await member.roles.add(toAdd, `Role menu: ${section.title}`);
  } catch (err) {
    console.error("Role menu error:", err);
    return interaction.followUp({ content: "I couldn't update your roles. Please tell a staff member.", flags: MessageFlags.Ephemeral });
  }

  const content = chosen.length
    ? `**${section.title}** set to ${chosen.map((id) => `<@&${id}>`).join(", ")}.`
    : `**${section.title}** cleared.`;
  return interaction.followUp({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

module.exports = { PREFIX, buildPanels, handleSelect };
