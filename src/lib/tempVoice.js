const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  ModalBuilder,
  OverwriteType,
  PermissionFlagsBits: P,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder
} = require("discord.js");
const config = require("../config");
const db = require("../db/db");
const { COLORS, embed } = require("./embeds");
const { isStaff } = require("./permissions");

// Custom voice channels: joining the hub creates a channel owned by that
// member, with a control panel in the channel's text chat. Empty channels
// are deleted after a grace period. Every custom ID starts with "tvc:".

const T = config.tempVoice || {};
const HUB_ID = T.hubChannelId;
const GRACE_MS = (T.graceSeconds ?? 120) * 1000;
const COOLDOWN_MS = (T.createCooldownSec ?? 30) * 1000;
const TEMPLATE = T.nameTemplate || "{name}'s VC";
const RENAME_WINDOW_MS = 10 * 60 * 1000; // Discord: 2 renames per channel per 10 minutes
const RENAME_MAX = 2;
const OWNER_PERMS = [P.ViewChannel, P.Connect, P.Speak, P.Stream, P.UseVAD];

const q = {
  insert: db.prepare("INSERT INTO temp_voice (channel_id, owner_id, created_at) VALUES (?, ?, ?)"),
  get: db.prepare("SELECT * FROM temp_voice WHERE channel_id = ?"),
  byOwner: db.prepare("SELECT * FROM temp_voice WHERE owner_id = ? LIMIT 1"),
  all: db.prepare("SELECT * FROM temp_voice"),
  remove: db.prepare("DELETE FROM temp_voice WHERE channel_id = ?"),
  setOwner: db.prepare("UPDATE temp_voice SET owner_id = ? WHERE channel_id = ?"),
  setPanel: db.prepare("UPDATE temp_voice SET panel_message_id = ? WHERE channel_id = ?"),
  setLocked: db.prepare("UPDATE temp_voice SET locked = ? WHERE channel_id = ?"),
  setHidden: db.prepare("UPDATE temp_voice SET hidden = ? WHERE channel_id = ?")
};

const deleteTimers = new Map(); // channelId -> timeout
const lastCreated = new Map(); // userId -> timestamp
const renames = new Map(); // channelId -> [timestamps]
const creating = new Set(); // userIds mid-creation, so a quick double join makes one channel

// --- Small helpers -----------------------------------------------------------------
function channelName(displayName) {
  return TEMPLATE.replace("{name}", displayName || "Member").slice(0, 100) || "Voice";
}

// Ms until another rename is allowed (0 = allowed now).
function renameWait(channelId, now = Date.now()) {
  const recent = (renames.get(channelId) || []).filter((t) => now - t < RENAME_WINDOW_MS);
  renames.set(channelId, recent);
  return recent.length >= RENAME_MAX ? recent[0] + RENAME_WINDOW_MS - now : 0;
}

function noteRename(channelId, now = Date.now()) {
  renames.set(channelId, [...(renames.get(channelId) || []), now]);
}

// The category's own setting for `id` and one permission: true, false or null.
// Unlock / unhide restore this, so a Verified-only category stays Verified-only.
function originalValue(category, id, permName) {
  const ow = category?.permissionOverwrites?.cache.get(id);
  if (!ow) return null;
  if (ow.allow.has(P[permName])) return true;
  if (ow.deny.has(P[permName])) return false;
  return null;
}

function humans(channel) {
  return channel.members.filter((m) => !m.user.bot).size;
}

function canManage(interaction, row) {
  return interaction.user.id === row.owner_id || isStaff(interaction.member);
}

const ephemeral = (interaction, content) => interaction.reply({ content, flags: MessageFlags.Ephemeral });

const recentlyRemoved = new Set(); // so the channel-delete log can skip our own cleanups

function forget(channelId) {
  recentlyRemoved.add(channelId);
  setTimeout(() => recentlyRemoved.delete(channelId), 60 * 1000);
  clearTimeout(deleteTimers.get(channelId));
  deleteTimers.delete(channelId);
  renames.delete(channelId);
  q.remove.run(channelId);
}

// --- Panel -------------------------------------------------------------------------
function panelMessage(row, channel) {
  const limit = channel?.userLimit ? `${channel.userLimit}` : "none";
  const e = embed(COLORS.brand)
    .setTitle("🎛️ Voice channel controls")
    .setDescription(
      [
        `**Owner:** <@${row.owner_id}>`,
        `**Status:** ${row.locked ? "🔒 Locked" : "🔓 Open"} · ${row.hidden ? "🙈 Hidden" : "👁 Visible"} · 👥 Limit: ${limit}`,
        "",
        "Only the owner (or staff) can use these. **Claim** works once the owner has left the channel.",
        "-# The channel is deleted 2 minutes after everyone leaves."
      ].join("\n")
    );
  const b = (action, label, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(`tvc:${action}:${row.channel_id}`).setLabel(label).setStyle(style);
  return {
    embeds: [e],
    components: [
      new ActionRowBuilder().addComponents(
        b("rename", "✏️ Rename"),
        b("limit", "👥 Limit"),
        b("lock", row.locked ? "🔓 Unlock" : "🔒 Lock"),
        b("hide", row.hidden ? "👁 Unhide" : "🙈 Hide")
      ),
      new ActionRowBuilder().addComponents(
        b("permit", "✅ Permit", ButtonStyle.Success),
        b("block", "⛔ Block", ButtonStyle.Danger),
        b("reset", "↩️ Reset"),
        b("kick", "👢 Kick", ButtonStyle.Danger)
      ),
      new ActionRowBuilder().addComponents(b("transfer", "👑 Transfer"), b("claim", "🙋 Claim", ButtonStyle.Primary))
    ],
    allowedMentions: { parse: [] }
  };
}

// Edits the panel in place, or posts a new one if it's gone. Best-effort.
async function refreshPanel(channel) {
  const row = q.get.get(channel.id);
  if (!row) return;
  try {
    const msg = row.panel_message_id ? await channel.messages.fetch(row.panel_message_id).catch(() => null) : null;
    if (msg) await msg.edit(panelMessage(row, channel));
    else q.setPanel.run((await channel.send(panelMessage(row, channel))).id, channel.id);
  } catch (err) {
    console.error(`Voice panel refresh failed in ${channel.id}:`, err.message);
  }
}

// --- Create / delete ----------------------------------------------------------------
async function onHubJoin(member, hub) {
  if (member.user.bot) return;
  if (!member.roles.cache.has(config.roles.verified)) {
    await member.voice.disconnect("Custom voice channels are for Verified members").catch(() => {});
    return;
  }
  if (creating.has(member.id)) return;

  const owned = q.byOwner.get(member.id);
  if (owned) {
    const existing = member.guild.channels.cache.get(owned.channel_id);
    if (existing) {
      await member.voice.setChannel(existing, "Back to their custom voice channel").catch(() => {});
      return;
    }
    forget(owned.channel_id);
  }

  const wait = COOLDOWN_MS - (Date.now() - (lastCreated.get(member.id) || 0));
  if (wait > 0) {
    await member.voice.disconnect("Custom voice channel cooldown").catch(() => {});
    await member.send(`⏳ You can make another voice channel in ${Math.ceil(wait / 1000)}s.`).catch(() => {});
    return;
  }

  creating.add(member.id);
  try {
    const parent = hub.parent;
    const overwrites = (parent ? [...parent.permissionOverwrites.cache.values()] : [])
      .filter((o) => o.id !== member.id && o.id !== member.client.user.id)
      .map((o) => ({ id: o.id, type: o.type, allow: o.allow.bitfield, deny: o.deny.bitfield }));
    overwrites.push({ id: member.id, type: OverwriteType.Member, allow: OWNER_PERMS });
    overwrites.push({ id: member.client.user.id, type: OverwriteType.Member, allow: [P.ViewChannel, P.Connect, P.SendMessages, P.EmbedLinks] });

    const channel = await member.guild.channels.create({
      name: channelName(member.displayName),
      type: ChannelType.GuildVoice,
      parent: parent?.id,
      bitrate: hub.bitrate,
      permissionOverwrites: overwrites,
      reason: `Custom voice channel for ${member.user.tag}`
    });
    q.insert.run(channel.id, member.id, Date.now());
    lastCreated.set(member.id, Date.now());

    try {
      await member.voice.setChannel(channel, "Moved into their new custom voice channel");
    } catch {
      forget(channel.id);
      await channel.delete("Owner left before the move").catch(() => {});
      return;
    }

    const msg = await channel
      .send({ content: `<@${member.id}>`, ...panelMessage(q.get.get(channel.id), channel), allowedMentions: { users: [member.id] } })
      .catch((err) => console.error("Voice panel post failed:", err.message));
    if (msg) q.setPanel.run(msg.id, channel.id);
  } finally {
    creating.delete(member.id);
  }
}

function scheduleDelete(client, channelId, delay = GRACE_MS) {
  clearTimeout(deleteTimers.get(channelId));
  deleteTimers.set(
    channelId,
    setTimeout(async () => {
      deleteTimers.delete(channelId);
      try {
        const channel = client.channels.cache.get(channelId) || (await client.channels.fetch(channelId).catch(() => null));
        if (!channel) return forget(channelId);
        if (humans(channel) > 0) return;
        forget(channelId);
        await channel.delete("Custom voice channel empty").catch((err) => console.error("Voice channel delete failed:", err.message));
      } catch (err) {
        console.error("Voice cleanup failed:", err.message);
      }
    }, delay)
  );
}

function cancelDelete(channelId) {
  clearTimeout(deleteTimers.get(channelId));
  deleteTimers.delete(channelId);
}

async function onVoiceUpdate(oldState, newState) {
  const from = oldState.channelId;
  const to = newState.channelId;
  if (from === to) return;
  if (to && q.get.get(to)) cancelDelete(to);
  if (to && to === HUB_ID && newState.member) await onHubJoin(newState.member, newState.channel);
  if (from && q.get.get(from)) {
    const channel = oldState.channel || oldState.guild.channels.cache.get(from);
    if (channel && humans(channel) === 0) scheduleDelete(newState.client, from);
  }
}

// On startup: drop rows for channels that are gone; start timers for empty ones.
function start(client) {
  for (const row of q.all.all()) {
    const channel = client.channels.cache.get(row.channel_id);
    if (!channel) forget(row.channel_id);
    else if (humans(channel) === 0) scheduleDelete(client, row.channel_id);
  }
}

// --- Actions -----------------------------------------------------------------------
async function setGate(channel, permName, closed) {
  const ids = [channel.guild.roles.everyone.id, config.roles.verified].filter(Boolean);
  for (const id of ids) {
    await channel.permissionOverwrites.edit(id, { [permName]: closed ? false : originalValue(channel.parent, id, permName) });
  }
}

async function transferOwnership(channel, row, newOwnerId) {
  await channel.permissionOverwrites.edit(newOwnerId, Object.fromEntries(["ViewChannel", "Connect", "Speak", "Stream", "UseVAD"].map((p) => [p, true])), {
    type: OverwriteType.Member
  });
  if (row.owner_id !== newOwnerId) await channel.permissionOverwrites.delete(row.owner_id).catch(() => {});
  q.setOwner.run(newOwnerId, channel.id);
  await refreshPanel(channel);
}

const PICK_LABELS = {
  permit: "Pick someone to let in (even when locked or hidden)",
  block: "Pick someone to block",
  reset: "Pick someone to clear their permit or block",
  kick: "Pick someone in the channel to kick",
  transfer: "Pick someone in the channel to make owner"
};

async function handleButton(interaction) {
  const [, action, channelId] = interaction.customId.split(":");
  const row = q.get.get(channelId);
  const channel = interaction.guild?.channels.cache.get(channelId);
  if (!row || !channel) return ephemeral(interaction, "This voice channel no longer exists.");

  if (action === "claim") {
    if (interaction.user.id === row.owner_id) return ephemeral(interaction, "You already own this channel.");
    if (!channel.members.has(interaction.user.id)) return ephemeral(interaction, "Join the channel first.");
    if (channel.members.has(row.owner_id)) return ephemeral(interaction, "The owner is still here. Ask them to transfer it.");
    await interaction.reply({ content: `👑 <@${interaction.user.id}> claimed this channel.`, allowedMentions: { parse: [] } });
    return transferOwnership(channel, row, interaction.user.id);
  }

  if (!canManage(interaction, row)) return ephemeral(interaction, "Only the channel owner (or staff) can use these.");

  if (action === "rename") {
    const wait = renameWait(channelId);
    if (wait) return ephemeral(interaction, `Discord only allows 2 renames every 10 minutes. Try again in ${Math.ceil(wait / 60000)} minute(s).`);
    return interaction.showModal(
      new ModalBuilder()
        .setCustomId(`tvc:renamem:${channelId}`)
        .setTitle("Rename channel")
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId("name").setLabel("New name").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100).setValue(channel.name.slice(0, 100))
          )
        )
    );
  }

  if (action === "limit") {
    return interaction.showModal(
      new ModalBuilder()
        .setCustomId(`tvc:limitm:${channelId}`)
        .setTitle("User limit")
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId("limit")
              .setLabel("Max people (0 = no limit)")
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
              .setMaxLength(2)
              .setValue(String(channel.userLimit || 0))
          )
        )
    );
  }

  if (action === "lock" || action === "hide") {
    await interaction.deferUpdate();
    const closing = action === "lock" ? !row.locked : !row.hidden;
    try {
      await setGate(channel, action === "lock" ? "Connect" : "ViewChannel", closing);
      (action === "lock" ? q.setLocked : q.setHidden).run(closing ? 1 : 0, channelId);
    } catch (err) {
      return interaction.followUp({ content: `Couldn't change that: ${err.message}`, flags: MessageFlags.Ephemeral });
    }
    return interaction.editReply(panelMessage(q.get.get(channelId), channel));
  }

  if (PICK_LABELS[action]) {
    const menu = new UserSelectMenuBuilder().setCustomId(`tvc:sel:${action}:${channelId}`).setPlaceholder(PICK_LABELS[action]).setMinValues(1).setMaxValues(1);
    return interaction.reply({ components: [new ActionRowBuilder().addComponents(menu)], flags: MessageFlags.Ephemeral });
  }
}

async function handleSelect(interaction) {
  const [, , action, channelId] = interaction.customId.split(":");
  const row = q.get.get(channelId);
  const channel = interaction.guild?.channels.cache.get(channelId);
  if (!row || !channel) return interaction.update({ content: "This voice channel no longer exists.", components: [] });
  if (!canManage(interaction, row)) return interaction.update({ content: "Only the channel owner (or staff) can do that.", components: [] });

  const user = interaction.users.first();
  const id = user?.id;
  if (!id) return interaction.update({ content: "Pick someone.", components: [] });
  const done = (content) => interaction.editReply({ content, components: [], allowedMentions: { parse: [] } });

  if (user.bot) return interaction.update({ content: "Bots can't be picked.", components: [] });
  if (id === row.owner_id && action !== "permit") return interaction.update({ content: "That's the owner.", components: [] });
  if ((action === "kick" || action === "transfer") && !channel.members.has(id)) {
    return interaction.update({ content: `<@${id}> isn't in the channel.`, components: [], allowedMentions: { parse: [] } });
  }

  await interaction.update({ content: "Working…", components: [] });
  try {
    if (action === "permit") {
      await channel.permissionOverwrites.edit(id, { ViewChannel: true, Connect: true }, { type: OverwriteType.Member });
      return done(`✅ <@${id}> can join, even when the channel is locked or hidden.`);
    }
    if (action === "reset") {
      await channel.permissionOverwrites.delete(id);
      return done(`↩️ Cleared any permit or block on <@${id}>.`);
    }

    const target = channel.members.get(id) || (await interaction.guild.members.fetch(id).catch(() => null));
    if (action === "block") {
      if (target && isStaff(target)) return done("Staff can't be blocked.");
      await channel.permissionOverwrites.edit(id, { ViewChannel: false, Connect: false }, { type: OverwriteType.Member });
      if (channel.members.has(id)) await target?.voice.disconnect("Blocked from custom voice channel").catch(() => {});
      return done(`⛔ Blocked <@${id}>.`);
    }
    if (action === "kick") {
      if (target && isStaff(target)) return done("Staff can't be kicked.");
      await target.voice.disconnect("Kicked from custom voice channel");
      return done(`👢 Kicked <@${id}>. They can rejoin unless you block them.`);
    }
    if (action === "transfer") {
      await transferOwnership(channel, row, id);
      return done(`👑 <@${id}> now owns this channel.`);
    }
  } catch (err) {
    console.error(`Voice ${action} failed:`, err.message);
    return done(`Couldn't do that: ${err.message}`);
  }
}

async function handleModal(interaction) {
  const [, action, channelId] = interaction.customId.split(":");
  const row = q.get.get(channelId);
  const channel = interaction.guild?.channels.cache.get(channelId);
  if (!row || !channel) return ephemeral(interaction, "This voice channel no longer exists.");
  if (!canManage(interaction, row)) return ephemeral(interaction, "Only the channel owner (or staff) can do that.");

  if (action === "renamem") {
    const name = interaction.fields.getTextInputValue("name").replace(/[\r\n]/g, " ").trim().slice(0, 100);
    if (!name) return ephemeral(interaction, "Give the channel a name.");
    const wait = renameWait(channelId);
    if (wait) return ephemeral(interaction, `Discord only allows 2 renames every 10 minutes. Try again in ${Math.ceil(wait / 60000)} minute(s).`);
    noteRename(channelId);
    await interaction.deferUpdate();
    // If Discord is still rate limiting (e.g. after a bot restart), don't leave the owner waiting.
    const renamed = await Promise.race([
      channel.setName(name, `Renamed by ${interaction.user.tag}`).then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 8000))
    ]).catch((err) => err);
    if (renamed instanceof Error) return interaction.followUp({ content: `Couldn't rename: ${renamed.message}`, flags: MessageFlags.Ephemeral });
    if (!renamed) return interaction.followUp({ content: "Discord is rate limiting renames. The new name will apply shortly.", flags: MessageFlags.Ephemeral });
    return interaction.editReply(panelMessage(row, channel));
  }

  if (action === "limitm") {
    const raw = interaction.fields.getTextInputValue("limit").trim();
    if (!/^\d{1,2}$/.test(raw)) return ephemeral(interaction, "Enter a number from 0 to 99 (0 = no limit).");
    await interaction.deferUpdate();
    try {
      await channel.setUserLimit(Number(raw), `Limit set by ${interaction.user.tag}`);
    } catch (err) {
      return interaction.followUp({ content: `Couldn't set the limit: ${err.message}`, flags: MessageFlags.Ephemeral });
    }
    return interaction.editReply(panelMessage(row, channel));
  }
}

module.exports = {
  channelName,
  renameWait,
  noteRename,
  originalValue,
  onVoiceUpdate,
  start,
  forget,
  isTempChannel: (channelId) => Boolean(q.get.get(channelId)) || recentlyRemoved.has(channelId),
  handleButton,
  handleSelect,
  handleModal
};
