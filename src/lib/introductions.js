const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, MessageType, ThreadAutoArchiveDuration } = require("discord.js");
const config = require("../config");
const db = require("../db/db");
const templates = require("../data/introTemplates");
const { COLORS, embed } = require("./embeds");
const { isStaff } = require("./permissions");
const mediaPurge = require("./mediaPurge");
const leveling = require("./leveling");

const KINDS = config.introductions; // { dom: { channelId, label }, ... }
const MIN_FILLED = 5;
const COMPLETE_WAIT_MS = 4 * 1000; // whole template arrived: repost almost at once
const PARTIAL_WAIT_MS = 90 * 1000; // looks split: wait for the rest
const NOTICE_MS = 20 * 1000;
const EMBED_LIMIT = 4096;
const MESSAGE_LIMIT = 6000;

const q = {
  get: db.prepare("SELECT * FROM introductions WHERE user_id = ? AND kind = ?"),
  upsert: db.prepare(
    `INSERT INTO introductions (user_id, kind, channel_id, message_ids, thread_id, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, kind) DO UPDATE SET channel_id = excluded.channel_id, message_ids = excluded.message_ids,
       thread_id = excluded.thread_id, created_at = excluded.created_at`
  ),
  bonus: db.prepare("INSERT INTO intro_bonus (user_id, given_at) VALUES (?, ?) ON CONFLICT(user_id) DO NOTHING")
};

// --- Template parsing --------------------------------------------------------
const norm = (s) => s.toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, " ").trim();
const SECTION_RE = /^\s*\**\s*([IVX]+)\.\s+(.+?)\s*\**\s*$/;

// Per kind: title line, section headings, and field labels (without the colon).
const PARSED = {};
for (const kind of Object.keys(templates)) {
  const lines = templates[kind].split("\n").map((l) => l.trim()).filter(Boolean);
  // "Fun Fact:" -> "Fun Fact"; "...BDSM?:" -> label "...BDSM?", match key without the "?"
  const labels = lines.filter((l) => l.endsWith(":")).map((l) => l.slice(0, -1));
  PARSED[kind] = {
    title: lines[0],
    labels: labels
      .map((l) => ({ text: l, base: l.replace(/\?$/, ""), key: norm(l.replace(/\?$/, "")) }))
      .sort((a, b) => b.key.length - a.key.length), // longest first, so "Hobbies & Interests" beats "Hobbies"
    lastLabel: norm(labels[labels.length - 1].replace(/\?$/, ""))
  };
}

// If `line` starts with a template label, return { label, value }.
function matchLabel(kind, line) {
  const cleaned = line.replace(/^[\s*_>•-]+/, "").replace(/\*\*/g, "");
  const n = norm(cleaned);
  for (const label of PARSED[kind].labels) {
    if (n.startsWith(label.key)) {
      // Cut the original text after the label and its colon (if any).
      let rest = cleaned.slice(label.base.length);
      rest = rest.replace(/^\s*\??\s*:?/, "").trim();
      return { label: label.text, value: rest };
    }
  }
  return null;
}

// Turn the member's text into sections of answered fields.
function parse(kind, text) {
  const sections = [];
  let current = { heading: null, fields: [], extra: [] };
  let lastField = null;
  const push = () => {
    if (current.heading || current.fields.length || current.extra.length) sections.push(current);
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (norm(line.replace(/\*/g, "")) === norm(PARSED[kind].title)) continue;
    const section = SECTION_RE.exec(line);
    if (section) {
      push();
      current = { heading: `${section[1]}. ${section[2]}`, fields: [], extra: [] };
      lastField = null;
      continue;
    }
    const m = matchLabel(kind, line);
    if (m) {
      lastField = { label: m.label, value: m.value };
      current.fields.push(lastField);
    } else if (lastField) {
      lastField.value = lastField.value ? `${lastField.value}\n${line}` : line; // answer continued on the next line
    } else {
      current.extra.push(line);
    }
  }
  push();

  const filled = sections.flatMap((s) => s.fields).filter((f) => f.value);
  const preferredName = filled.find((f) => norm(f.label) === "preferred name")?.value.split("\n")[0];
  return { sections, filledCount: filled.length, preferredName };
}

function looksComplete(kind, text) {
  return norm(text).includes(PARSED[kind].lastLabel);
}

// --- Rendering ---------------------------------------------------------------
function renderSection(s) {
  const lines = [];
  if (s.heading) lines.push(`__**${s.heading}**__`);
  for (const f of s.fields) if (f.value) lines.push(`**${f.label}:** ${f.value}`);
  lines.push(...s.extra);
  return lines.length > (s.heading ? 1 : 0) ? lines.join("\n") : null;
}

// Split section blocks into embed descriptions of at most EMBED_LIMIT chars.
function chunkDescriptions(blocks) {
  const out = [];
  let cur = "";
  for (let block of blocks) {
    while (block.length > EMBED_LIMIT) {
      if (cur) out.push(cur), (cur = "");
      out.push(block.slice(0, EMBED_LIMIT));
      block = block.slice(EMBED_LIMIT);
    }
    const joined = cur ? `${cur}\n\n${block}` : block;
    if (joined.length > EMBED_LIMIT) {
      out.push(cur);
      cur = block;
    } else cur = joined;
  }
  if (cur) out.push(cur);
  return out;
}

function buildMessages(kind, member, parsed) {
  const blocks = parsed.sections.map(renderSection).filter(Boolean);
  const descriptions = chunkDescriptions(blocks);
  const title = `${KINDS[kind].label} Introduction · ${member.displayName}`.slice(0, 256);
  const embeds = descriptions.map((d, i) => {
    const e = embed(COLORS.brand).setDescription(d).setTimestamp(null);
    if (i === 0) e.setAuthor({ name: member.displayName, iconURL: member.displayAvatarURL() }).setTitle(title).setThumbnail(member.displayAvatarURL({ size: 256 }));
    return e;
  });
  embeds[embeds.length - 1].setFooter({ text: `${member.user.username} · ID ${member.id}` }).setTimestamp();

  // Group embeds into messages under Discord's 6000-char / 10-embed limits.
  const messages = [];
  let group = [];
  let size = 0;
  for (const e of embeds) {
    const len = (e.data.description?.length || 0) + (e.data.title?.length || 0) + (e.data.author?.name?.length || 0) + (e.data.footer?.text?.length || 0);
    if (group.length && (size + len > MESSAGE_LIMIT || group.length === 10)) {
      messages.push(group);
      group = [];
      size = 0;
    }
    group.push(e);
    size += len;
  }
  if (group.length) messages.push(group);

  return messages.map((group, i) => ({
    content: i === 0 ? `📜 **Introduction from ${member}**` : `📜 *Introduction from ${member} (continued)*`,
    embeds: group,
    allowedMentions: { parse: [] }
  }));
}

// --- Panels and buttons ------------------------------------------------------
function kindForChannel(channelId) {
  return Object.keys(KINDS).find((k) => KINDS[k].channelId === channelId) || null;
}

function isIntroChannel(channelId) {
  return Boolean(kindForChannel(channelId));
}

// Plain-text panel: the template is message content (never an embed or code
// block), so long-press -> Copy Text works on mobile and copies it cleanly.
function buildPanel(kind) {
  const label = KINDS[kind].label;
  const intro =
    `How to introduce yourself as a ${label}: copy the template below, fill in your answers after each colon, and post it here. ` +
    "I'll post your name here and your full introduction in its thread.On mobile, tap **DM me the template** or long-press this message and choose **Copy Text**. " +
    "Long intros can be sent in more than one message; post them back to back.";
  return {
    content: `${intro}\n\n${templates[kind]}`,
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`intro:copy:${kind}`).setLabel("Copy template").setEmoji("📋").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`intro:dm:${kind}`).setLabel("DM me the template").setEmoji("✉️").setStyle(ButtonStyle.Secondary)
      )
    ],
    allowedMentions: { parse: [] }
  };
}

async function handleButton(interaction) {
  const [, action, kind] = interaction.customId.split(":");
  if (!templates[kind]) return;
  if (action === "copy") {
    return interaction.reply({ content: templates[kind], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }
  if (action === "dm") {
    const sent = await interaction.user.send({ content: templates[kind], allowedMentions: { parse: [] } }).catch(() => null);
    return interaction.reply({
      content: sent
        ? "✉️ Sent to your DMs. Long-press it and choose **Copy Text**, fill it in, then post it back in this channel."
        : "I couldn't DM you (your DMs may be closed). Use **Copy template** instead.",
      flags: MessageFlags.Ephemeral
    });
  }
}

// --- Incoming intros -----------------------------------------------------------
const pending = new Map(); // `${userId}:${channelId}` -> { messages, texts, timer }

async function textOf(message) {
  let text = message.content || "";
  // Over 2000 chars Discord turns the text into a message.txt attachment.
  for (const att of message.attachments.values()) {
    const isText = att.name?.toLowerCase().endsWith(".txt") || att.contentType?.startsWith("text/plain");
    if (!isText || att.size > 100_000) continue;
    const body = await fetch(att.url)
      .then((r) => (r.ok ? r.text() : ""))
      .catch(() => "");
    if (body) text = text ? `${text}\n${body}` : body;
  }
  return text;
}

async function handleMessage(message) {
  if (message.author.bot || message.system || !message.guild) return;
  const kind = kindForChannel(message.channelId);
  if (!kind) return;

  const key = `${message.author.id}:${message.channelId}`;
  const entry = pending.get(key) || { messages: [], texts: [], timer: null };
  entry.messages.push(message);
  entry.texts.push(await textOf(message));
  pending.set(key, entry);

  clearTimeout(entry.timer);
  const wait = looksComplete(kind, entry.texts.join("\n")) ? COMPLETE_WAIT_MS : PARTIAL_WAIT_MS;
  entry.timer = setTimeout(() => {
    pending.delete(key);
    finish(kind, entry).catch((err) => console.error("Introduction failed:", err));
  }, wait);
}

async function deleteMessages(messages) {
  mediaPurge.markDeleting(messages.map((m) => m.id)); // keep them out of the delete log
  for (const m of messages) await m.delete().catch(() => {});
}

// Move the template panel back to the bottom of the channel so members never
// have to scroll up for it: post a fresh one, pin it, delete the old one(s).
function isPanel(message, kind) {
  return (
    message.author.id === message.client.user.id &&
    message.components.some((row) => row.components?.some((c) => c.customId === `intro:copy:${kind}`))
  );
}

async function repostPanel(channel, kind) {
  const old = new Map();
  const pins = await channel.messages.fetchPins().catch(() => null);
  for (const { message } of pins?.items || []) if (isPanel(message, kind)) old.set(message.id, message);
  const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  for (const m of recent?.values() || []) if (isPanel(m, kind)) old.set(m.id, m);

  const panel = await channel.send(buildPanel(kind));
  await panel.pin().catch(() => {});
  await deleteMessages([...old.values()]);

  // Drop the "pinned a message" notice so the panel really is the last message.
  const after = await channel.messages.fetch({ limit: 5, after: panel.id }).catch(() => null);
  const pinNotices = [...(after?.values() || [])].filter((m) => m.type === MessageType.ChannelPinnedMessage);
  await deleteMessages(pinNotices);
}

async function notice(channel, member, text) {
  const msg = await channel.send({ content: `${member} ${text}`, allowedMentions: { users: [member.id] } }).catch(() => null);
  if (msg) setTimeout(() => msg.delete().catch(() => {}), NOTICE_MS);
}

async function finish(kind, { messages, texts }) {
  const first = messages[0];
  const channel = first.channel;
  const member = first.member || (await first.guild.members.fetch(first.author.id).catch(() => null));
  if (!member) return;

  const parsed = parse(kind, texts.join("\n"));
  if (parsed.filledCount < MIN_FILLED) {
    if (isStaff(member)) return; // staff can leave notes in the channel
    await deleteMessages(messages);
    return notice(
      channel,
      member,
      `this channel is for ${KINDS[kind].label} introductions only. Copy the template from the pinned message, fill in at least ${MIN_FILLED} answers, and post it here.`
    );
  }

  // Post the new intro before removing anything, so a failure loses nothing.
  // The channel only gets a short name line; the full intro goes in its thread.
  const name = (parsed.preferredName || member.displayName).replace(/[\r\n]/g, " ");
  const failed = () => notice(channel, member, "I couldn't post your introduction. Please let staff know.");
  let starter;
  try {
    starter = await channel.send({ content: `📜 **${name.slice(0, 200)}** · ${member}`, allowedMentions: { parse: [] } });
  } catch (err) {
    await failed();
    throw err;
  }

  let thread;
  try {
    thread = await starter.startThread({
      name: `${name}'s Introduction`.slice(0, 100),
      autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
      reason: `Introduction thread for ${member.user.tag}`
    });
    for (const p of buildMessages(kind, member, parsed)) await thread.send(p);
  } catch (err) {
    await thread?.delete("Introduction failed").catch(() => {});
    await starter.delete().catch(() => {});
    await failed();
    throw err;
  }

  await thread
    .send({
      content: `👋 ${member}, this is the thread for **your introduction**. Members can reply here to say hello and get to know you.`,
      allowedMentions: { users: [member.id] }
    })
    .catch(() => {});

  await deleteMessages(messages);

  // Replace an earlier intro of the same kind.
  const old = q.get.get(member.id, kind);
  if (old) {
    const oldChannel = await member.client.channels.fetch(old.channel_id).catch(() => null);
    if (old.thread_id) {
      const oldThread = await member.client.channels.fetch(old.thread_id).catch(() => null);
      await oldThread?.delete("Introduction replaced").catch(() => {});
    }
    if (oldChannel) {
      for (const id of old.message_ids.split(",")) await oldChannel.messages.delete(id).catch(() => {});
    }
  }
  q.upsert.run(member.id, kind, channel.id, starter.id, thread.id, Date.now());
  await repostPanel(channel, kind).catch((err) => console.error("Could not repost intro panel:", err.message));

  // One-time XP bonus for the first introduction of any kind.
  if (q.bonus.run(member.id, Date.now()).changes > 0 && config.leveling.introBonusXp > 0) {
    await leveling.addXp(member, config.leveling.introBonusXp, thread || channel);
  }
}

module.exports = { buildPanel, handleButton, handleMessage, isIntroChannel, kindForChannel, parse, KINDS };
