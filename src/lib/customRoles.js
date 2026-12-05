const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } = require("discord.js");
const config = require("../config");
const db = require("../db/db");
const economy = require("./economy");
const { isStaff } = require("./permissions");
const { COLORS, embed } = require("./embeds");

const C = config.customRoles;

const q = {
  insert: db.prepare("INSERT INTO custom_roles (user_id, kind, name, color, price_paid, role_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"),
  setReview: db.prepare("UPDATE custom_roles SET review_message_id = ? WHERE id = ?"),
  get: db.prepare("SELECT * FROM custom_roles WHERE id = ?"),
  remove: db.prepare("DELETE FROM custom_roles WHERE id = ?"),
  pendingFor: db.prepare("SELECT * FROM custom_roles WHERE user_id = ? AND status = 'pending' LIMIT 1"),
  ownedBy: db.prepare("SELECT * FROM custom_roles WHERE user_id = ? AND kind = 'new' AND status = 'approved' ORDER BY id DESC LIMIT 1"),
  decide: db.prepare("UPDATE custom_roles SET status = ?, decided_by = ?, reason = ?, role_id = COALESCE(?, role_id) WHERE id = ? AND status = 'pending'"),
  allApproved: db.prepare("SELECT user_id, role_id FROM custom_roles WHERE kind = 'new' AND status = 'approved' AND role_id IS NOT NULL"),
  markRemoved: db.prepare("UPDATE custom_roles SET status = 'removed' WHERE user_id = ? AND status = 'approved'")
};

// "#ff66aa", "ff66aa" or "#f6a" -> integer, or null.
function parseColor(input) {
  let hex = (input || "").trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) hex = hex.replace(/./g, (c) => c + c);
  return /^[0-9a-f]{6}$/i.test(hex) ? parseInt(hex, 16) : null;
}

const hex = (n) => `#${n.toString(16).padStart(6, "0")}`;

function cleanName(name) {
  return (name || "").replace(/[\r\n]/g, " ").replace(/@(everyone|here)/gi, "$1").trim().slice(0, 100);
}

// The member's current custom role, if it still exists in the guild.
async function currentRole(guild, userId) {
  const row = q.ownedBy.get(userId);
  if (!row?.role_id) return null;
  const role = guild.roles.cache.get(row.role_id) || (await guild.roles.fetch(row.role_id).catch(() => null));
  return role ? { row, role } : null;
}

function reviewRow(id, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`crole:approve:${id}`).setLabel("Approve").setEmoji("✅").setStyle(ButtonStyle.Success).setDisabled(disabled),
    new ButtonBuilder().setCustomId(`crole:deny:${id}`).setLabel("Deny").setEmoji("✖️").setStyle(ButtonStyle.Danger).setDisabled(disabled)
  );
}

function reviewEmbed(r, member, oldRole) {
  const e = embed(r.color)
    .setTitle(r.kind === "new" ? `Custom role request #${r.id}` : `Custom role change #${r.id}`)
    .setDescription(`${member} paid ${economy.format(r.price_paid)} and is waiting for approval.`)
    .addFields({ name: "Name", value: r.name, inline: true }, { name: "Colour", value: hex(r.color), inline: true });
  if (oldRole) e.addFields({ name: "Current role", value: `${oldRole.name} (${oldRole.hexColor})`, inline: true });
  return e.setAuthor({ name: member.user.tag, iconURL: member.displayAvatarURL() });
}

// --- Requests ----------------------------------------------------------------
// kind: "new" or "edit". name/color may be null on edit (keep current).
async function request(interaction, kind, { name, color }) {
  const member = interaction.member;
  if (q.pendingFor.get(member.id)) return interaction.reply({ content: "You already have a request waiting for staff.", flags: MessageFlags.Ephemeral });

  const existing = await currentRole(interaction.guild, member.id);
  if (kind === "new" && existing) return interaction.reply({ content: `You already have ${existing.role}. Use **/customrole edit** to change it.`, flags: MessageFlags.Ephemeral });
  if (kind === "edit" && !existing) return interaction.reply({ content: "You don't have a custom role yet. Use **/customrole request**.", flags: MessageFlags.Ephemeral });

  const finalName = cleanName(name) || existing?.role.name;
  const finalColor = color ?? existing?.role.color;
  if (!finalName) return interaction.reply({ content: "Give your role a name.", flags: MessageFlags.Ephemeral });
  if (finalColor == null) return interaction.reply({ content: "Give a colour as a hex code, like `#ff66aa`.", flags: MessageFlags.Ephemeral });

  const reviewChannel = await interaction.client.channels.fetch(C.reviewChannel).catch(() => null);
  if (!reviewChannel?.isTextBased()) return interaction.reply({ content: "Custom roles aren't set up yet. Please tell staff.", flags: MessageFlags.Ephemeral });

  const price = kind === "new" ? C.price : C.editPrice;
  const reason = kind === "new" ? "Custom role request" : "Custom role change";
  const id = db.transaction(() => {
    if (!economy.spend(member.id, price, reason)) return null;
    return Number(q.insert.run(member.id, kind, finalName, finalColor, price, existing?.role.id || null, Date.now()).lastInsertRowid);
  })();
  if (!id) {
    return interaction.reply({
      content: `This costs ${economy.format(price)} and you have ${economy.format(economy.balance(member.id))}.`,
      flags: MessageFlags.Ephemeral
    });
  }

  const r = q.get.get(id);
  try {
    const msg = await reviewChannel.send({ embeds: [reviewEmbed(r, member, existing?.role)], components: [reviewRow(id)], allowedMentions: { parse: [] } });
    q.setReview.run(msg.id, id);
  } catch (err) {
    db.transaction(() => {
      q.remove.run(id);
      economy.add(member.id, price, `Refund: ${reason} could not be posted`);
    })();
    throw err;
  }

  return interaction.reply({
    content: `📨 Sent to staff: **${finalName}** (${hex(finalColor)}). ${economy.format(price)} were taken and will be refunded if it's denied.`,
    flags: MessageFlags.Ephemeral
  });
}

// --- Review buttons ------------------------------------------------------------
async function handleButton(interaction) {
  if (!isStaff(interaction.member)) return interaction.reply({ content: "Only staff can do that.", flags: MessageFlags.Ephemeral });
  const [, action, rawId] = interaction.customId.split(":");
  const r = q.get.get(Number(rawId));
  if (!r || r.status !== "pending") return interaction.reply({ content: "This request has already been handled.", flags: MessageFlags.Ephemeral });

  if (action === "deny") {
    const modal = new ModalBuilder()
      .setCustomId(`crole:denymodal:${r.id}`)
      .setTitle("Deny custom role")
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId("reason").setLabel("Reason (sent to the member)").setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(500)
        )
      );
    return interaction.showModal(modal);
  }

  if (action === "approve") {
    if (approving.has(r.id)) return interaction.reply({ content: "Another staff member is approving this right now.", flags: MessageFlags.Ephemeral });
    approving.add(r.id);
    try {
      return await approve(interaction, r);
    } finally {
      approving.delete(r.id);
    }
  }
}

const approving = new Set(); // request ids being approved, so a double click can't make two roles

async function approve(interaction, r) {
  {
    await interaction.deferUpdate();
    const guild = interaction.guild;
    const member = await guild.members.fetch(r.user_id).catch(() => null);
    if (!member) {
      denyTx(r.id, interaction.user.id, "Member left the server");
      return finishReview(interaction, r.id, "✖️ Member left the server; refunded.");
    }

    let role;
    try {
      if (r.kind === "edit") {
        role = guild.roles.cache.get(r.role_id) || (await guild.roles.fetch(r.role_id).catch(() => null));
        if (!role) throw new Error("Their custom role no longer exists.");
        await role.edit({ name: r.name, color: r.color, reason: `Custom role change #${r.id} approved by ${interaction.user.tag}` });
      } else {
        const divider = await getDivider(guild);
        role = await guild.roles.create({
          name: r.name,
          color: r.color,
          permissions: [],
          mentionable: false,
          position: divider ? divider.position : undefined, // lands directly below the divider
          reason: `Custom role #${r.id} for ${member.user.tag}, approved by ${interaction.user.tag}`
        });
        await member.roles.add(divider ? [role, divider] : [role], "Custom role approved");
      }
    } catch (err) {
      console.error(`Custom role #${r.id} approve failed:`, err);
      if (role && r.kind === "new") await role.delete().catch(() => {});
      return interaction.followUp({ content: `Couldn't apply the role: ${err.message}. Check my Manage Roles permission and role position.`, flags: MessageFlags.Ephemeral });
    }

    if (q.decide.run("approved", interaction.user.id, null, role.id, r.id).changes === 0) return;
    await member.send(`✅ Your custom role **${r.name}** in **${guild.name}** was approved!`).catch(() => {});
    return finishReview(interaction, r.id, `✅ Approved by ${interaction.user}: ${role}`);
  }
}

const denyTx = db.transaction((id, staffId, reason) => {
  const r = q.get.get(id);
  if (q.decide.run("denied", staffId, reason, null, id).changes === 0) return null;
  economy.add(r.user_id, r.price_paid, `Refund: custom role #${id} denied`, staffId);
  return r;
});

async function handleModal(interaction) {
  if (!isStaff(interaction.member)) return interaction.reply({ content: "Only staff can do that.", flags: MessageFlags.Ephemeral });
  const id = Number(interaction.customId.split(":")[2]);
  const reason = interaction.fields.getTextInputValue("reason");
  const r = denyTx(id, interaction.user.id, reason);
  if (!r) return interaction.reply({ content: "This request has already been handled.", flags: MessageFlags.Ephemeral });
  await interaction.deferUpdate();
  const user = await interaction.client.users.fetch(r.user_id).catch(() => null);
  await user
    ?.send(`✖️ Your custom role request **${r.name}** in **${interaction.guild.name}** was denied: ${reason}\nYour ${economy.format(r.price_paid)} were refunded.`)
    .catch(() => {});
  return finishReview(interaction, id, `✖️ Denied by ${interaction.user}: ${reason}`);
}

async function finishReview(interaction, id, outcome) {
  const msg = interaction.message;
  if (!msg) return;
  const e = embed(COLORS.muted).setTitle(msg.embeds[0]?.title || `Custom role #${id}`);
  if (msg.embeds[0]?.description) e.setDescription(`${msg.embeds[0].description}\n\n**${outcome}**`);
  if (msg.embeds[0]?.fields?.length) e.addFields(msg.embeds[0].fields);
  await msg.edit({ embeds: [e], components: [reviewRow(id, true)], allowedMentions: { parse: [] } }).catch(() => {});
}

// --- Staff removal ---------------------------------------------------------------
async function remove(guild, userId, staffUser) {
  const current = await currentRole(guild, userId);
  q.markRemoved.run(userId);
  if (C.dividerRoleId) {
    const member = await guild.members.fetch(userId).catch(() => null);
    await member?.roles.remove(C.dividerRoleId, "Custom role removed").catch(() => {});
  }
  if (!current) return false;
  await current.role.delete(`Custom role removed by ${staffUser.tag}`).catch(() => {});
  return true;
}

// --- Divider -------------------------------------------------------------------
async function getDivider(guild) {
  if (!C.dividerRoleId) return null;
  return guild.roles.cache.get(C.dividerRoleId) || (await guild.roles.fetch(C.dividerRoleId).catch(() => null));
}

// On startup: every live custom role sits directly under the divider, members
// with a custom role have the divider, and members without one don't.
async function syncDivider(guild, members) {
  const divider = await getDivider(guild);
  if (!divider) return;

  const owners = new Map(); // userId -> role
  for (const row of q.allApproved.all()) {
    const role = guild.roles.cache.get(row.role_id);
    if (role) owners.set(row.user_id, role);
  }

  // Every custom role must sit in the block directly below the divider.
  for (const role of owners.values()) {
    const d = guild.roles.cache.get(divider.id);
    if (role.position < d.position && role.position >= d.position - owners.size) continue;
    const target = role.position > d.position ? d.position : d.position - 1; // either way: just below the divider
    await role.setPosition(target, { reason: "Custom roles go under the custom role divider" }).catch((err) => console.error(`Moving custom role ${role.name} failed:`, err.message));
  }

  let added = 0;
  let removed = 0;
  for (const member of members.values()) {
    const has = member.roles.cache.has(divider.id);
    const owns = owners.has(member.id) && member.roles.cache.has(owners.get(member.id).id);
    try {
      if (owns && !has) {
        await member.roles.add(divider, "Has a custom role");
        added++;
      } else if (!owns && has) {
        await member.roles.remove(divider, "No custom role");
        removed++;
      }
    } catch (err) {
      console.error(`Custom role divider sync failed for ${member.user.tag}:`, err.message);
    }
  }
  console.log(`Custom role divider: +${added} / -${removed} member(s).`);
}

module.exports = { parseColor, request, handleButton, handleModal, remove, syncDivider };
