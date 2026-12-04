const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags, ThreadAutoArchiveDuration } = require("discord.js");
const config = require("../config");
const db = require("../db/db");
const { isStaff } = require("./permissions");
const { COLORS, embed, clip } = require("./embeds");
const { sendLog } = require("./logChannels");

const CLOSE_PREFIX = "sup:close:";
const KIND_LABEL = { support: "Support", blackout: "BLACKOUT" };

const q = {
  insert: db.prepare("INSERT INTO support_tickets (user_id, channel_id, topic, kind, opened_at) VALUES (?, ?, ?, ?, ?)"),
  setThread: db.prepare("UPDATE support_tickets SET thread_id = ? WHERE id = ?"),
  get: db.prepare("SELECT * FROM support_tickets WHERE id = ?"),
  openForUser: db.prepare("SELECT * FROM support_tickets WHERE user_id = ? AND kind = ? AND status = 'open' ORDER BY id DESC LIMIT 1"),
  openByThread: db.prepare("SELECT * FROM support_tickets WHERE thread_id = ? AND status = 'open'"),
  close: db.prepare("UPDATE support_tickets SET status = 'closed', closed_by = ?, closed_at = ? WHERE id = ? AND status = 'open'"),
  remove: db.prepare("DELETE FROM support_tickets WHERE id = ?")
};

function closeRow(ticketId, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${CLOSE_PREFIX}${ticketId}`).setLabel("CLOSE").setEmoji("🔒").setStyle(ButtonStyle.Secondary).setDisabled(disabled)
  );
}

// The member's open ticket of this kind, if its thread still exists.
async function findOpen(client, userId, kind) {
  const existing = q.openForUser.get(userId, kind);
  if (!existing) return null;
  const thread = await client.channels.fetch(existing.thread_id).catch(() => null);
  if (thread) {
    if (thread.archived) await thread.setArchived(false).catch(() => {});
    return { ticket: existing, thread };
  }
  q.remove.run(existing.id); // thread vanished; start fresh
  return null;
}

// Create a private thread in `channel` with the member, ping Owner + Staff,
// post `intro` (an embed builder) with a CLOSE button, and record the ticket.
// Throws if Discord refuses; nothing is left behind in that case.
async function createTicketThread({ member, channel, kind, topic = null, intro, namePrefix }) {
  const ticketId = Number(q.insert.run(member.id, channel.id, topic, kind, Date.now()).lastInsertRowid);
  let thread;
  try {
    thread = await channel.threads.create({
      name: `${namePrefix}-${member.user.username}`.slice(0, 100),
      type: ChannelType.PrivateThread,
      invitable: false,
      autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
      reason: `${KIND_LABEL[kind]} ticket #${ticketId} for ${member.user.tag}`
    });
    await thread.members.add(member.id);
    await thread.send({
      content: `${member} <@&${config.roles.owner}> <@&${config.roles.staff}>`,
      embeds: [intro.setTitle(`${KIND_LABEL[kind]} #${ticketId}`)],
      components: [closeRow(ticketId)],
      allowedMentions: { users: [member.id], roles: [config.roles.owner, config.roles.staff] }
    });
    q.setThread.run(thread.id, ticketId);
  } catch (err) {
    q.remove.run(ticketId);
    if (thread) await thread.delete().catch(() => {});
    throw err;
  }
  return { ticket: q.get.get(ticketId), thread };
}

async function open(interaction) {
  const member = interaction.member;
  const topic = interaction.options.getString("topic")?.trim() || null;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const existing = await findOpen(interaction.client, member.id, "support");
  if (existing) return interaction.editReply(`You already have a support ticket open: ${existing.thread}`);

  const channel = interaction.channel;
  if (!channel || channel.type !== ChannelType.GuildText) {
    return interaction.editReply("Use /gethelp in a regular text channel (not a thread, voice or forum channel).");
  }

  let created;
  try {
    created = await createTicketThread({
      member,
      channel,
      kind: "support",
      topic,
      namePrefix: "help",
      intro: embed(COLORS.info).setDescription(
        `${member} needs help. Only you and staff can see this thread.\n\n` +
          (topic ? `**Topic:** ${clip(topic, 1000)}\n\n` : "") +
          "Describe what's going on and a staff member will be with you. Press **CLOSE** when it's sorted."
      )
    });
  } catch (err) {
    console.error("Could not open support thread:", err);
    return interaction.editReply("I couldn't open a support thread here. Try another channel, or message a staff member.");
  }
  const { ticket, thread } = created;

  const e = embed(COLORS.info)
    .setTitle(`Support #${ticket.id} opened`)
    .addFields(
      { name: "Member", value: `${member} (${member.user.tag}, ${member.id})` },
      { name: "Thread", value: `${thread}`, inline: true },
      { name: "Opened in", value: `${channel}`, inline: true }
    );
  if (topic) e.addFields({ name: "Topic", value: clip(topic) });
  await sendLog(interaction.client, "ticketLog", e);

  return interaction.editReply(`Your support ticket is open: ${thread}`);
}

async function handleClose(interaction) {
  const ticket = q.get.get(Number(interaction.customId.slice(CLOSE_PREFIX.length)));
  if (!ticket) return interaction.reply({ content: "Ticket not found.", flags: MessageFlags.Ephemeral });
  if (interaction.user.id !== ticket.user_id && !isStaff(interaction.member)) {
    return interaction.reply({ content: "Only the member who opened this or staff can close it.", flags: MessageFlags.Ephemeral });
  }
  if (q.close.run(interaction.user.id, Date.now(), ticket.id).changes === 0) {
    return interaction.reply({ content: "This ticket is already closed.", flags: MessageFlags.Ephemeral });
  }

  await interaction.update({ components: [closeRow(ticket.id, true)] });
  const thread = interaction.channel;
  await thread.send({ content: `🔒 Ticket closed by ${interaction.user}.`, allowedMentions: { parse: [] } }).catch(() => {});
  await thread.setLocked(true).catch(() => {});
  await thread.setArchived(true).catch(() => {});

  await sendLog(
    interaction.client,
    "ticketLog",
    embed(COLORS.muted)
      .setTitle(`${KIND_LABEL[ticket.kind] || "Support"} #${ticket.id} closed`)
      .addFields(
        { name: "Member", value: `<@${ticket.user_id}> (${ticket.user_id})` },
        { name: "Closed by", value: `${interaction.user}`, inline: true },
        { name: "Thread", value: `<#${ticket.thread_id}>`, inline: true },
        { name: "Opened", value: `<t:${Math.floor(ticket.opened_at / 1000)}:f>`, inline: true }
      )
  );
}

// Thread deleted by hand: mark the ticket closed so the member can open another.
function onThreadDelete(thread) {
  const ticket = q.openByThread.get(thread.id);
  if (ticket) q.close.run(null, Date.now(), ticket.id);
}

async function handleButton(interaction) {
  if (interaction.customId.startsWith(CLOSE_PREFIX)) return handleClose(interaction);
}

module.exports = { open, handleButton, onThreadDelete, findOpen, createTicketThread };
