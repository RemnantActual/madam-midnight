const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThreadAutoArchiveDuration
} = require("discord.js");
const config = require("../config");
const db = require("../db/db");
const { isStaff } = require("./permissions");
const { COLORS, embed, clip } = require("./embeds");
const { sendLog, isVerificationThread } = require("./logChannels");

const START_ID = "ver:start";
const ACCEPT_PREFIX = "ver:accept:";
const DENY_PREFIX = "ver:deny:";
const DENY_ACTION_PREFIX = "ver:denyact:"; // ver:denyact:<retry|kick|ban>:<ticketId>
const DENY_MODAL_PREFIX = "ver:denymodal:"; // ver:denymodal:<retry|kick|ban>:<ticketId>

const SWEEP_MS = 5 * 60 * 1000;
const IDLE_HOURS = config.verification.idleCloseHours || 0; // 0 = never close idle tickets

const ACTIONS = {
  retry: { label: "Retry", status: "denied_retry", outcome: "Denied: may retry", style: ButtonStyle.Secondary },
  kick: { label: "Kick", status: "kicked", outcome: "Denied: kicked", style: ButtonStyle.Danger },
  ban: { label: "Ban", status: "banned", outcome: "Denied: banned", style: ButtonStyle.Danger }
};

// ---------- DB ----------

const q = {
  insert: db.prepare("INSERT INTO verification_tickets (user_id, opened_at) VALUES (?, ?)"),
  setThread: db.prepare("UPDATE verification_tickets SET thread_id = ?, control_message_id = ? WHERE id = ?"),
  get: db.prepare("SELECT * FROM verification_tickets WHERE id = ?"),
  openForUser: db.prepare("SELECT * FROM verification_tickets WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1"),
  openByThread: db.prepare("SELECT * FROM verification_tickets WHERE thread_id = ? AND status = 'open'"),
  // Only an open ticket can be decided: the WHERE makes two staff clicking at
  // once safe -- the second click changes 0 rows.
  decide: db.prepare(
    "UPDATE verification_tickets SET status = ?, decided_by = ?, decided_at = ?, reason = ?, delete_at = ? WHERE id = ? AND status = 'open'"
  ),
  due: db.prepare("SELECT * FROM verification_tickets WHERE delete_at IS NOT NULL AND delete_at <= ? AND thread_id IS NOT NULL"),
  // Idle close: only tickets whose member has never posted in the thread.
  markPosted: db.prepare(
    "UPDATE verification_tickets SET member_posted_at = ? WHERE thread_id = ? AND user_id = ? AND status = 'open' AND member_posted_at IS NULL"
  ),
  idle: db.prepare(
    "SELECT * FROM verification_tickets WHERE status = 'open' AND member_posted_at IS NULL AND thread_id IS NOT NULL AND opened_at <= ?"
  ),
  closeIdle: db.prepare(
    "UPDATE verification_tickets SET status = 'closed', decided_at = ?, reason = ?, delete_at = ? WHERE id = ? AND status = 'open' AND member_posted_at IS NULL"
  ),
  clearDelete: db.prepare("UPDATE verification_tickets SET delete_at = NULL WHERE id = ?"),
  remove: db.prepare("DELETE FROM verification_tickets WHERE id = ?")
};

function deleteAtFromNow() {
  return Date.now() + config.verification.threadDeleteHours * 60 * 60 * 1000;
}

// ---------- Panel ----------

function buildPanel() {
  const e = embed(COLORS.brand)
    .setTitle("🔞 Verification Required")
    .setDescription(
      [
        "**Midnight Temptations is an 18+ community.** Every member must verify their age before getting access to the rest of the server.",
        "",
        "**How to verify**",
        "1. Press **VERIFY** below. A private thread opens that only you and staff can see.",
        "2. In that thread, send **a photo of your ID** with your **date of birth and face visible**. You may cover everything else (name, address, ID number).",
        "3. Send **a selfie holding a sheet of paper or your notes app** with **Midnight Temptations** ***and*** **today's date** written on it.",
        "4. Wait for a staff member to review. You'll be pinged with the result."
      ].join("\n")
    )
    .addFields(
      {
        name: "Rules",
        value: [
          "• Verification is only done through this private, approved method. Follow the verification team's instructions.",
          "• Altered, edited, fraudulent or borrowed ID will result in **immediate removal**.",
          "• Giving false age information or trying to bypass verification means removal and a possible **permanent ban**.",
          "• Refusing or failing to verify means no access to restricted areas, and you may be removed."
        ].join("\n")
      },
      {
        name: "Your privacy",
        value: [
          "• **Never post ID in public channels.** Only use your private verification thread.",
          "• Only authorized verification staff see your photos. Staff must not save, screenshot, share or distribute them.",
          "• Your photos are **deleted immediately** after a decision, and the thread itself is deleted shortly after.",
          "• Verification is for age eligibility and community safety, never for exploitation, harassment or intimidation."
        ].join("\n")
      }
    )
    .setFooter({ text: "Your privacy matters." });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(START_ID).setLabel("VERIFY").setEmoji("✅").setStyle(ButtonStyle.Success)
  );
  return { embeds: [e], components: [row] };
}

function controlRow(ticketId, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${ACCEPT_PREFIX}${ticketId}`).setLabel("ACCEPT").setStyle(ButtonStyle.Success).setDisabled(disabled),
    new ButtonBuilder().setCustomId(`${DENY_PREFIX}${ticketId}`).setLabel("DENY").setStyle(ButtonStyle.Danger).setDisabled(disabled)
  );
}

// ---------- VERIFY ----------

async function fetchThread(client, threadId) {
  if (!threadId) return null;
  return client.channels.fetch(threadId).catch(() => null);
}

async function handleStart(interaction) {
  const member = interaction.member;
  if (member.roles.cache.has(config.roles.verified)) {
    return interaction.reply({ content: "You're already verified. 💋", flags: MessageFlags.Ephemeral });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const existing = q.openForUser.get(member.id);
  if (existing) {
    const thread = await fetchThread(interaction.client, existing.thread_id);
    if (thread) {
      if (thread.archived) await thread.setArchived(false).catch(() => {});
      await thread.members.add(member.id).catch(() => {});
      return interaction.editReply(`You already have a verification thread open: ${thread}`);
    }
    // The thread is gone (deleted by hand, or creation failed): start over.
    q.remove.run(existing.id);
  }

  const channel = interaction.channel;
  if (!channel || channel.type !== ChannelType.GuildText) {
    return interaction.editReply("Verification has to be started from the verification channel.");
  }

  const ticketId = Number(q.insert.run(member.id, Date.now()).lastInsertRowid);
  let thread;
  try {
    thread = await channel.threads.create({
      name: `verify-${member.user.username}`.slice(0, 100),
      type: ChannelType.PrivateThread,
      invitable: false,
      autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
      reason: `Verification ticket #${ticketId} for ${member.user.tag}`
    });
    await thread.members.add(member.id);

    const intro = embed(COLORS.brand)
      .setTitle(`Verification #${ticketId}`)
      .setDescription(
        [
          `Welcome ${member}! Please send the following **in this thread**:`,
          "",
          "📷 **1.** A photo of your **ID** with your **date of birth and face visible**. Cover anything else you like.",
          "🤳 **2.** A **selfie** holding a sheet of paper or your notes app that says **Midnight Temptations** ***and*** **today's date**.",
          "",
          "Staff will review and press ACCEPT or DENY. Your photos are deleted as soon as a decision is made.",
          ...(IDLE_HOURS ? ["", `⏰ If you don't post anything here within **${IDLE_HOURS} hour${IDLE_HOURS === 1 ? "" : "s"}**, this thread closes. You can press VERIFY again any time.`] : [])
        ].join("\n")
      );

    const control = await thread.send({
      content: `${member} <@&${config.roles.owner}> <@&${config.roles.staff}>`,
      embeds: [intro],
      components: [controlRow(ticketId)],
      allowedMentions: { users: [member.id], roles: [config.roles.owner, config.roles.staff] }
    });
    q.setThread.run(thread.id, control.id, ticketId);
  } catch (err) {
    console.error("Could not open verification thread:", err);
    q.remove.run(ticketId);
    if (thread) await thread.delete().catch(() => {});
    return interaction.editReply("I couldn't open your verification thread. Please contact a staff member.");
  }

  await sendLog(
    interaction.client,
    "ticketLog",
    embed(COLORS.info)
      .setTitle(`Verification #${ticketId} opened`)
      .addFields(
        { name: "Member", value: `${member} (${member.user.tag}, ${member.id})` },
        { name: "Thread", value: `${thread}` }
      )
  );

  return interaction.editReply(`Your private verification thread is ready: ${thread}`);
}

// ---------- Decisions ----------

function staffOnly(interaction) {
  if (isStaff(interaction.member)) return false;
  interaction.reply({ content: "Only staff can do that.", flags: MessageFlags.Ephemeral }).catch(() => {});
  return true;
}

function ticketFromId(customId, prefix) {
  return q.get.get(Number(customId.slice(prefix.length)));
}

async function handleAccept(interaction) {
  if (staffOnly(interaction)) return;
  const ticket = ticketFromId(interaction.customId, ACCEPT_PREFIX);
  if (!ticket || ticket.status !== "open") {
    return interaction.reply({ content: "This ticket has already been decided.", flags: MessageFlags.Ephemeral });
  }

  const member = await interaction.guild.members.fetch(ticket.user_id).catch(() => null);
  if (!member) {
    return interaction.reply({
      content: "That member is no longer in the server. Use DENY → Retry or Ban to close the ticket.",
      flags: MessageFlags.Ephemeral
    });
  }

  if (q.decide.run("accepted", interaction.user.id, Date.now(), null, deleteAtFromNow(), ticket.id).changes === 0) {
    return interaction.reply({ content: "This ticket has already been decided.", flags: MessageFlags.Ephemeral });
  }

  await interaction.update({ components: [controlRow(ticket.id, true)] });

  const reason = `Verified by ${interaction.user.tag} (ticket #${ticket.id})`;
  try {
    await member.roles.add([config.roles.verified, ...config.roles.verifiedDividers], reason);
    await member.roles.remove(config.roles.unverified, reason);
  } catch (err) {
    console.error("Could not update roles on accept:", err);
    await interaction.followUp({
      content: "⚠️ Ticket accepted, but I couldn't change their roles. Check that my role is above the verification roles.",
      flags: MessageFlags.Ephemeral
    });
  }

  await finishTicket(interaction.client, q.get.get(ticket.id), {
    color: COLORS.ok,
    outcome: "Accepted",
    threadNote: `✅ ${member} you're verified! Welcome to **Midnight Temptations**. Pick your roles in <#${config.channels.roles}>.`
  });
}

async function handleDeny(interaction) {
  if (staffOnly(interaction)) return;
  const ticket = ticketFromId(interaction.customId, DENY_PREFIX);
  if (!ticket || ticket.status !== "open") {
    return interaction.reply({ content: "This ticket has already been decided.", flags: MessageFlags.Ephemeral });
  }
  const row = new ActionRowBuilder().addComponents(
    Object.entries(ACTIONS).map(([key, a]) =>
      new ButtonBuilder().setCustomId(`${DENY_ACTION_PREFIX}${key}:${ticket.id}`).setLabel(a.label).setStyle(a.style)
    )
  );
  return interaction.reply({
    content: [
      `How should ticket #${ticket.id} be denied?`,
      "**Retry**: they stay unverified and can press VERIFY again.",
      "**Kick**: removed from the server, can rejoin.",
      "**Ban**: banned from the server."
    ].join("\n"),
    components: [row],
    flags: MessageFlags.Ephemeral
  });
}

async function handleDenyAction(interaction) {
  if (staffOnly(interaction)) return;
  const [action, id] = interaction.customId.slice(DENY_ACTION_PREFIX.length).split(":");
  if (!ACTIONS[action]) return;
  const modal = new ModalBuilder()
    .setCustomId(`${DENY_MODAL_PREFIX}${action}:${id}`)
    .setTitle(`Deny: ${ACTIONS[action].label}`)
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("reason")
          .setLabel("Reason (sent to the member)")
          .setStyle(TextInputStyle.Paragraph)
          .setMaxLength(1000)
          .setRequired(true)
      )
    );
  return interaction.showModal(modal);
}

async function handleDenyModal(interaction) {
  if (staffOnly(interaction)) return;
  const [action, id] = interaction.customId.slice(DENY_MODAL_PREFIX.length).split(":");
  const a = ACTIONS[action];
  if (!a) return;
  const reason = interaction.fields.getTextInputValue("reason").trim();

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const ticket = q.get.get(Number(id));
  if (!ticket || q.decide.run(a.status, interaction.user.id, Date.now(), reason, deleteAtFromNow(), ticket.id).changes === 0) {
    return interaction.editReply("This ticket has already been decided.");
  }

  const guild = interaction.guild;
  const user = await interaction.client.users.fetch(ticket.user_id).catch(() => null);

  // DM first: after a kick or ban we may no longer share a server with them.
  const dmText = {
    retry: `Your verification for **Midnight Temptations** was not approved.\n**Reason:** ${reason}\n\nYou can try again by pressing VERIFY in the verification channel.`,
    kick: `Your verification for **Midnight Temptations** was denied and you have been removed from the server.\n**Reason:** ${reason}`,
    ban: `Your verification for **Midnight Temptations** was denied and you have been banned from the server.\n**Reason:** ${reason}`
  }[action];
  const dmSent = user ? await user.send(dmText).then(() => true).catch(() => false) : false;

  const auditReason = `Verification denied by ${interaction.user.tag} (ticket #${ticket.id}): ${reason}`.slice(0, 512);
  let actionError = null;
  try {
    if (action === "kick") {
      const member = await guild.members.fetch(ticket.user_id).catch(() => null);
      if (member) await member.kick(auditReason);
    } else if (action === "ban") {
      await guild.bans.create(ticket.user_id, { reason: auditReason, deleteMessageSeconds: 0 });
    }
  } catch (err) {
    console.error(`Could not ${action} on deny:`, err);
    actionError = err.message;
  }

  await disableControls(await fetchThread(interaction.client, ticket.thread_id), ticket);

  await finishTicket(interaction.client, q.get.get(ticket.id), {
    color: action === "retry" ? COLORS.warn : COLORS.bad,
    outcome: a.outcome,
    threadNote:
      action === "retry"
        ? `❌ <@${ticket.user_id}> your verification was not approved.\n**Reason:** ${reason}\nYou can press VERIFY again to start a new one.`
        : `❌ Verification denied (${a.label.toLowerCase()}).`,
    extra: [
      { name: "DM delivered", value: dmSent ? "Yes" : "No", inline: true },
      ...(actionError ? [{ name: "Action failed", value: clip(actionError) }] : [])
    ]
  });

  return interaction.editReply(
    `Ticket #${ticket.id}: ${a.outcome}.${dmSent ? "" : " (Couldn't DM them.)"}${actionError ? ` ⚠️ ${a.label} failed: ${actionError}` : ""}`
  );
}

// ---------- Cleanup ----------

// Disable the ACCEPT/DENY buttons on the thread's control message.
async function disableControls(thread, ticket) {
  if (!thread || !ticket.control_message_id) return;
  await thread.messages
    .fetch(ticket.control_message_id)
    .then((m) => m.edit({ components: [controlRow(ticket.id, true)] }))
    .catch(() => {});
}

// Delete every message in the thread that could hold ID material
// (attachments, or links that embed an image), from anyone but the bot.
async function purgeIdMaterial(thread) {
  let before;
  let deleted = 0;
  for (let page = 0; page < 20; page++) {
    const batch = await thread.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch || batch.size === 0) break;
    for (const msg of batch.values()) {
      if (msg.author.id === thread.client.user.id) continue;
      if (msg.attachments.size > 0 || msg.embeds.length > 0 || msg.stickers.size > 0) {
        await msg.delete().then(() => deleted++).catch(() => {});
      }
    }
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  return deleted;
}

// After a decision: wipe ID material now, post the outcome, lock and archive
// the thread, and log it. The sweep deletes the thread at delete_at.
async function finishTicket(client, ticket, { color, outcome, threadNote, extra = [] }) {
  const thread = await fetchThread(client, ticket.thread_id);
  let purged = 0;
  if (thread) {
    if (thread.archived) await thread.setArchived(false).catch(() => {});
    purged = await purgeIdMaterial(thread);
    await thread
      .send({
        content: `${threadNote}\n\n-# ID photos have been deleted. This thread will be deleted <t:${Math.floor(ticket.delete_at / 1000)}:R>.`,
        allowedMentions: { users: [ticket.user_id] }
      })
      .catch(() => {});
    await thread.setLocked(true).catch(() => {});
    await thread.setArchived(true).catch(() => {});
  }

  const fields = [
    { name: "Member", value: `<@${ticket.user_id}> (${ticket.user_id})` },
    { name: "Outcome", value: outcome, inline: true },
    { name: "Decided by", value: ticket.decided_by ? `<@${ticket.decided_by}>` : "System", inline: true },
    { name: "Opened", value: `<t:${Math.floor(ticket.opened_at / 1000)}:f>`, inline: true },
    { name: "Decided", value: `<t:${Math.floor((ticket.decided_at || Date.now()) / 1000)}:f>`, inline: true },
    { name: "ID material deleted", value: `${purged} message(s)`, inline: true }
  ];
  if (ticket.reason) fields.push({ name: "Reason", value: clip(ticket.reason) });
  fields.push(...extra);

  await sendLog(client, "ticketLog", embed(color).setTitle(`Verification #${ticket.id}: ${outcome}`).addFields(fields));
}

// Member left while their ticket was open.
async function onMemberLeave(client, userId) {
  const ticket = q.openForUser.get(userId);
  if (!ticket) return;
  if (q.decide.run("left", null, Date.now(), "Member left the server", deleteAtFromNow(), ticket.id).changes === 0) return;
  await finishTicket(client, q.get.get(ticket.id), {
    color: COLORS.muted,
    outcome: "Closed: member left",
    threadNote: "Member left the server. Ticket closed."
  });
}

// A staff member deleted an open thread by hand: close the ticket so the
// member can start again.
function onThreadDelete(thread) {
  const ticket = q.openByThread.get(thread.id);
  if (ticket) q.decide.run("closed", null, Date.now(), "Thread deleted manually", null, ticket.id);
}

// Called for every message: a post by the member stops the idle close for good.
function notePost(message) {
  if (message.author?.bot || message.system || !isVerificationThread(message.channel)) return;
  q.markPosted.run(Date.now(), message.channelId, message.author.id);
}

// Looks through the whole thread, for posts made while the bot was off.
// Throws if the history can't be read.
async function memberHasPosted(thread, userId) {
  let before;
  for (;;) {
    const batch = await thread.messages.fetch({ limit: 100, before });
    if (batch.some((m) => m.author.id === userId && !m.system)) return true;
    if (batch.size < 100) return false;
    before = batch.last().id;
  }
}

async function closeIdleTicket(client, ticket) {
  let thread;
  try {
    thread = await client.channels.fetch(ticket.thread_id);
  } catch (err) {
    if (err.code !== 10003) throw err; // 10003 = thread deleted
    q.closeIdle.run(Date.now(), "Thread no longer exists", null, ticket.id);
    return;
  }
  if (await memberHasPosted(thread, ticket.user_id)) {
    q.markPosted.run(Date.now(), ticket.thread_id, ticket.user_id);
    return;
  }
  const reason = `No post from the member within ${IDLE_HOURS} hour(s)`;
  if (q.closeIdle.run(Date.now(), reason, deleteAtFromNow(), ticket.id).changes === 0) return;
  if (thread.archived) await thread.setArchived(false).catch(() => {});
  await disableControls(thread, ticket);
  await finishTicket(client, q.get.get(ticket.id), {
    color: COLORS.muted,
    outcome: "Closed: no response",
    threadNote: `⏰ <@${ticket.user_id}> this verification closed because nothing was posted. Press VERIFY in <#${config.channels.verify}> to start again.`
  });
}

async function sweep(client) {
  if (IDLE_HOURS) {
    for (const ticket of q.idle.all(Date.now() - IDLE_HOURS * 60 * 60 * 1000)) {
      // On any error the ticket stays open and is tried again next sweep.
      await closeIdleTicket(client, ticket).catch((err) => console.error(`Idle check for verification #${ticket.id} failed:`, err.message));
    }
  }
  for (const ticket of q.due.all(Date.now())) {
    const thread = await fetchThread(client, ticket.thread_id);
    if (thread) {
      const ok = await thread.delete(`Verification #${ticket.id} closed`).then(() => true).catch((err) => {
        console.error(`Could not delete verification thread ${ticket.thread_id}:`, err.message);
        return false;
      });
      if (!ok) continue; // try again next sweep
    }
    q.clearDelete.run(ticket.id);
  }
}

function startSweep(client) {
  const run = () => sweep(client).catch((err) => console.error("Verification sweep error:", err));
  run();
  setInterval(run, SWEEP_MS);
}

async function handleButton(interaction) {
  const id = interaction.customId;
  if (id === START_ID) return handleStart(interaction);
  if (id.startsWith(ACCEPT_PREFIX)) return handleAccept(interaction);
  if (id.startsWith(DENY_ACTION_PREFIX)) return handleDenyAction(interaction);
  if (id.startsWith(DENY_PREFIX)) return handleDeny(interaction);
}

async function handleModal(interaction) {
  if (interaction.customId.startsWith(DENY_MODAL_PREFIX)) return handleDenyModal(interaction);
}

module.exports = { buildPanel, handleButton, handleModal, onMemberLeave, onThreadDelete, notePost, sweep, startSweep };
