const { ActionRowBuilder, MessageFlags, StringSelectMenuBuilder } = require("discord.js");
const config = require("../config");
const { COLORS, embed, clip } = require("./embeds");

const ROWS_PER_MESSAGE = 5; // Discord's limit on component rows per message
const MAX_OPTIONS = 25; // Discord's limit on options per select menu

// Two panels share this engine. custom_id: <prefix><sectionKey>[:<chunk>]
const PANELS = {
  main: { prefix: "roles:", menus: () => config.roleMenus },
  kinky: { prefix: "kroles:", menus: () => config.kinkyMenus }
};

// Sections in config order, skipping any with no options; Dynamic Role is
// always last on the main panel.
function sections(panelKey) {
  return Object.entries(PANELS[panelKey].menus())
    .filter(([, s]) => s.options.length > 0)
    .sort(([a], [b]) => (a === "dynamic") - (b === "dynamic"));
}

// Split a section's options into menus of at most 25, as evenly as possible.
function chunks(section) {
  const n = Math.ceil(section.options.length / MAX_OPTIONS);
  const size = Math.ceil(section.options.length / n);
  const out = [];
  for (let i = 0; i < section.options.length; i += size) out.push(section.options.slice(i, i + size));
  return out;
}

function parseId(customId) {
  for (const [panelKey, p] of Object.entries(PANELS)) {
    if (!customId.startsWith(p.prefix)) continue;
    const [key, chunk = "0"] = customId.slice(p.prefix.length).split(":");
    const section = p.menus()[key];
    if (!section) return null;
    return { panelKey, key, section, chunk: Number(chunk) };
  }
  return null;
}

function isRoleMenu(customId) {
  return Object.values(PANELS).some((p) => customId.startsWith(p.prefix));
}

function menuRow(panelKey, key, chunkIndex) {
  const section = PANELS[panelKey].menus()[key];
  const parts = chunks(section);
  const opts = parts[chunkIndex];
  const multi = parts.length > 1;
  const placeholder = multi
    ? `${section.title} (${chunkIndex + 1}/${parts.length}): ${opts[0].label} → ${opts[opts.length - 1].label}`
    : section.placeholder || section.title;
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`${PANELS[panelKey].prefix}${key}${multi ? `:${chunkIndex}` : ""}`)
      .setPlaceholder(placeholder.slice(0, 150))
      .setMinValues(0) // clearing a menu removes its roles
      .setMaxValues(section.multi ? opts.length : 1)
      .addOptions(
        opts.map((o) => ({
          label: o.label,
          value: o.roleId,
          ...(o.description ? { description: o.description.slice(0, 100) } : {}),
          ...(o.emoji ? { emoji: o.emoji } : {})
        }))
      )
  );
}

function allRows(panelKey) {
  return sections(panelKey).flatMap(([key, s]) => chunks(s).map((_, i) => menuRow(panelKey, key, i)));
}

function dynamicNames(keys) {
  const label = { dom: "Dom", switch: "Switch", sub: "Sub" };
  return keys.map((k) => `**${label[k] || k}**`).join(" or ");
}

function mainEmbed() {
  return embed(COLORS.brand)
    .setTitle("🎭 Choose Your Roles")
    .setDescription(
      "Pick **one** option from each menu (Pings lets you pick several). Picking again replaces your choice; clearing a menu removes the role."
    )
    .addFields(
      sections("main").map(([, s]) => ({ name: s.title, value: clip(s.options.map((o) => `<@&${o.roleId}>`).join("\n")), inline: true }))
    );
}

function kinkyEmbed() {
  const menus = config.kinkyMenus;
  const play = menus.play.options
    .map((o) => `${o.emoji || "•"} <@&${o.roleId}>: ${o.description}${o.blackout ? " **Picking this immediately alerts staff and opens a private thread.**" : ""}`)
    .join("\n");
  return embed(COLORS.brand)
    .setTitle("⛓️ Kinky Roles")
    .setDescription(
      [
        "**Your type decides what you can pick.** Your Dynamic Role (picked in the main roles channel) unlocks the matching list:",
        `• **Dom Types**: ${dynamicNames(menus.domType.requires)} only`,
        `• **Sub Types**: ${dynamicNames(menus.subType.requires)} only`,
        "• **Play Status, Kinks, Limits and Kinky Pings**: everyone",
        "",
        "You **can't** pick roles that don't match your type, but you **can** pick as many matching ones as you like. If you change your Dynamic Role, type roles that no longer match are removed.",
        "",
        "**Kinks vs Limits:** an item can't be both. Picking it in one list removes it from the other.",
        "**How the menus work:** each menu replaces your picks *in that menu*, so select everything you want from it each time. Clearing a menu removes those roles."
      ].join("\n")
    )
    .addFields({
      name: "Play Status (one at a time, last menu)",
      value: clip(`${play}

🗝️ Typing **obsidian** in any chat does the same as picking Blackout.`)
    });
}

// One message per 5 menus. The first carries the embed.
function buildPanels(panelKey) {
  const rows = allRows(panelKey);
  const first = panelKey === "kinky" ? kinkyEmbed() : mainEmbed();
  const panels = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_MESSAGE) {
    panels.push({ ...(i === 0 ? { embeds: [first] } : {}), components: rows.slice(i, i + ROWS_PER_MESSAGE), allowedMentions: { parse: [] } });
  }
  return panels;
}

function qualifies(member, section) {
  if (!section.requires) return true;
  return section.requires.some((k) => member.roles.cache.has(config.dynamicKeys[k]));
}

// Work out every role change one select causes: the chunk itself, the
// Kink/Limit swap, and the section dividers. Pure, so it can be tested.
function planChange(member, panelKey, key, chunkIndex, values) {
  const menus = PANELS[panelKey].menus();
  const section = menus[key];
  const scope = (section.multi ? chunks(section)[chunkIndex] : section.options).map((o) => o.roleId);
  const chosen = values.filter((v) => scope.includes(v));
  const hasRole = (id) => member.roles.cache.has(id);

  const add = new Set(chosen.filter((id) => !hasRole(id)));
  const remove = new Set(scope.filter((id) => !chosen.includes(id) && hasRole(id)));
  const swapped = [];

  if (section.swapWith && menus[section.swapWith]) {
    const other = menus[section.swapWith];
    for (const id of add) {
      const label = section.options.find((o) => o.roleId === id)?.label;
      const twin = other.options.find((o) => o.label === label);
      if (twin && hasRole(twin.roleId)) {
        remove.add(twin.roleId);
        swapped.push(label);
      }
    }
  }

  // Divider sync for this section and its swap partner.
  const after = (id) => add.has(id) || (hasRole(id) && !remove.has(id));
  for (const s of [section, section.swapWith ? menus[section.swapWith] : null]) {
    if (!s?.divider) continue;
    const any = s.options.some((o) => after(o.roleId));
    if (any && !hasRole(s.divider)) add.add(s.divider);
    if (!any && hasRole(s.divider)) remove.add(s.divider);
  }

  return { section, chosen, add: [...add], remove: [...remove], swapped, otherTitle: section.swapWith ? menus[section.swapWith].title : null };
}

async function handleSelect(interaction) {
  const parsed = parseId(interaction.customId);
  if (!parsed) return;
  const { panelKey, key, section, chunk } = parsed;
  const member = interaction.member;

  if (!member.roles.cache.has(config.roles.verified)) {
    return interaction.reply({ content: "You need to be verified before picking roles.", flags: MessageFlags.Ephemeral });
  }
  if (interaction.values.length && !qualifies(member, section)) {
    return interaction.reply({
      content: `**${section.title}** roles are only for members with the ${dynamicNames(section.requires)} Dynamic Role. Pick your Dynamic Role in <#${config.channels.roles}> first.`,
      flags: MessageFlags.Ephemeral
    });
  }

  const change = planChange(member, panelKey, key, chunk, interaction.values);
  const wasBlackout = section.options.some((o) => o.blackout && member.roles.cache.has(o.roleId));
  const nowBlackout = section.options.some((o) => o.blackout && change.chosen.includes(o.roleId));

  // Reset the menus in the clicker's view by rebuilding this message's own
  // rows, so the same option can be picked again later.
  const rows = interaction.message.components
    .map((row) => parseId(row.components[0]?.customId || ""))
    .filter(Boolean)
    .map((p) => menuRow(p.panelKey, p.key, p.chunk));
  await interaction.update({ components: rows });

  try {
    if (change.remove.length) await member.roles.remove(change.remove, `Role menu: ${section.title}`);
    if (change.add.length) await member.roles.add(change.add, `Role menu: ${section.title}`);
  } catch (err) {
    console.error("Role menu error:", err);
    return interaction.followUp({ content: "I couldn't update your roles. Please tell a staff member.", flags: MessageFlags.Ephemeral });
  }

  let content = change.chosen.length
    ? `**${section.title}** set to ${change.chosen.map((id) => `<@&${id}>`).join(", ")}.`
    : `**${section.title}** cleared.`;
  if (change.swapped.length) content += `\nRemoved from **${change.otherTitle}**: ${change.swapped.join(", ")}.`;
  if (nowBlackout && !wasBlackout) content += "\n🚨 **Staff have been alerted** and a private thread is opening for you.";
  await interaction.followUp({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

  if (nowBlackout && !wasBlackout) {
    await require("./blackout").trigger(member).catch((err) => console.error("Blackout trigger failed:", err));
  }
}

// Remove type roles (and their dividers) a member no longer qualifies for,
// e.g. after switching from Dom to Sub.
async function removeMismatched(member) {
  const drop = [];
  for (const s of Object.values(config.kinkyMenus)) {
    if (!s.requires || qualifies(member, s)) continue;
    for (const o of s.options) if (member.roles.cache.has(o.roleId)) drop.push(o.roleId);
    if (s.divider && member.roles.cache.has(s.divider)) drop.push(s.divider);
  }
  if (drop.length) await member.roles.remove(drop, "Dynamic Role changed: removing type roles that no longer match");
  return drop;
}

module.exports = { buildPanels, handleSelect, isRoleMenu, removeMismatched, planChange };
