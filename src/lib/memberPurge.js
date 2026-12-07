const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, Routes } = require("discord.js");
const config = require("../config");
const db = require("../db/db");
const { canPurge } = require("./permissions");
const { COLORS, embed } = require("./embeds");
const { sendLog, isLogChannel, isVerificationThread } = require("./logChannels");
const mediaPurge = require("./mediaPurge");
const { fetchAllMembers } = require("./members");

// Deletes everything a member has posted, for /delete and when they leave.
// Never touches log channels, verification threads, or support/Blackout threads.

const DAY_MS = 24 * 60 * 60 * 1000;
const BULK_LIMIT_MS = 14 * DAY_MS - 5 * 60 * 1000; // bulk delete refuses messages older than 14 days
const TEXT_LOG_MS = config.messageLog.retentionDays * DAY_MS;
const RETRY_MS = 10 * 60 * 1000;
const PAGE = 25;
const MAX_OFFSET = 9975;
const MAX_PASSES = 10;
const FILE_CHARS = 2_000_000; // under Discord's upload limit even with 4-byte characters
const DISCORD_EPOCH = 1420070400000;
const GONE = new Set([10003, 10008]); // unknown channel, unknown message

const q = {
  add: db.prepare("INSERT INTO purge_jobs (user_id, reason, requested_by, cutoff_id, created_at) VALUES (?, ?, ?, ?, ?)"),
  pending: db.prepare("SELECT * FROM purge_jobs WHERE status = 'pending' ORDER BY id"),
  finish: db.prepare("UPDATE purge_jobs SET status = ? WHERE id = ?"),
  cached: db.prepare("SELECT * FROM message_cache WHERE author_id = ?"),
  uncache: db.prepare("DELETE FROM message_cache WHERE id = ?"),
  ticketThread: db.prepare("SELECT 1 FROM support_tickets WHERE thread_id = ?"),
  intros: db.prepare("SELECT * FROM introductions WHERE user_id = ?"),
  removeIntro: db.prepare("DELETE FROM introductions WHERE user_id = ? AND kind = ?"),
  roster: db.prepare("SELECT user_id FROM member_roster"),
  inRoster: db.prepare("SELECT 1 FROM member_roster WHERE user_id = ?"),
  rosterAdd: db.prepare("INSERT INTO member_roster (user_id) VALUES (?) ON CONFLICT(user_id) DO NOTHING"),
  rosterRemove: db.prepare("DELETE FROM member_roster WHERE user_id = ?")
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const snowflakeAt = (ms) => BigInt(ms - DISCORD_EPOCH) << 22n;
const timeOf = (id) => Number(BigInt(id) >> 22n) + DISCORD_EPOCH;

function mainGuild(client) {
  return client.guilds.cache.get(process.env.GUILD_ID) || client.guilds.cache.first();
}

// --- Queue ---------------------------------------------------------------------
let running = false;
let retryTimer = null;

function enqueue(client, userId, reason, { requestedBy = null, cutoffId }) {
  q.add.run(userId, reason, requestedBy, String(cutoffId), Date.now());
  kick(client);
}

// Cutoff for a leave: now, or their newest known message if this PC's clock is behind.
function leaveCutoff(userId) {
  return q.cached.all(userId).reduce((max, r) => (BigInt(r.id) > max ? BigInt(r.id) : max), snowflakeAt(Date.now()));
}

function kick(client) {
  if (running) return;
  running = true;
  runQueue(client)
    .catch((err) => console.error("Message wipe queue error:", err))
    .finally(() => {
      running = false;
    });
}

async function runQueue(client) {
  const postponed = new Set();
  for (;;) {
    const job = q.pending.all().find((j) => !postponed.has(j.id));
    if (!job) break;
    try {
      await runJob(client, job);
      q.finish.run("done", job.id);
    } catch (err) {
      console.error(`Message wipe #${job.id} stopped:`, err.message);
      if ([400, 401, 403, 404].includes(err.status)) {
        q.finish.run("failed", job.id);
        await sendLog(
          client,
          "serverLog",
          embed(COLORS.bad).setDescription(`⚠️ **Message wipe failed** for <@${job.user_id}> (${job.user_id}): ${err.message}\nSome or all of their messages are still up.`)
        );
      } else {
        postponed.add(job.id); // temporary problem: try again later
      }
    }
  }
  if (postponed.size) {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => kick(client), RETRY_MS);
  }
}

// --- Finding messages ------------------------------------------------------------
async function searchPage(client, guildId, userId, maxId, offset) {
  const query = new URLSearchParams({
    author_id: userId,
    include_nsfw: "true", // without this, age-restricted channels are skipped
    sort_by: "timestamp",
    sort_order: "desc",
    limit: String(PAGE),
    offset: String(offset),
    max_id: String(maxId)
  });
  for (let attempt = 0; attempt < 30; attempt++) {
    const res = await client.rest.get(Routes.guildMessagesSearch(guildId), { query });
    if (Array.isArray(res?.messages)) return res;
    await sleep(Math.max(1, res?.retry_after || 2) * 1000); // 110000: index not ready yet
  }
  throw new Error("Discord's message search isn't ready");
}

// Every message by the member up to the cutoff: Map of id -> { id, channelId, content, attachments }.
async function findMessages(client, guildId, userId, cutoff) {
  const found = new Map();
  // Stored copies first: search can lag behind messages sent seconds ago.
  for (const r of q.cached.all(userId)) {
    if (BigInt(r.id) <= cutoff) found.set(r.id, { id: r.id, channelId: r.channel_id, content: r.content, attachments: r.attachments });
  }
  let maxId = cutoff + 1n;
  let offset = 0;
  for (;;) {
    const res = await searchPage(client, guildId, userId, maxId, offset);
    const hits = res.messages.flat();
    if (hits.length === 0) {
      // Discord may return a short or empty page while more results remain.
      if (res.total_results > offset + PAGE && offset + PAGE <= MAX_OFFSET) {
        offset += PAGE;
        continue;
      }
      return found;
    }
    let lowest = maxId;
    for (const m of hits) {
      const id = BigInt(m.id);
      if (id < lowest) lowest = id;
      if (m.author?.id !== userId || id > cutoff) continue;
      found.set(m.id, { id: m.id, channelId: m.channel_id, content: m.content, attachments: (m.attachments || []).map((a) => a.filename).join(", ") });
    }
    maxId = lowest < maxId ? lowest : maxId - 1n;
    offset = 0;
  }
}

// --- Text record -------------------------------------------------------------------
const MEDIA_LINK =
  /https?:\/\/(?:(?:cdn\.discordapp\.com|media\.discordapp\.net|images-ext-\d+\.discordapp\.net|(?:[\w-]+\.)*(?:tenor|giphy|imgur|redgifs)\.com)\/\S*|\S+\.(?:png|jpe?g|gif|webp|mp4|mov|webm)\S*)/gi;

// Posts the recent text before anything is deleted. Throws if it can't.
async function postTextLog(client, job, groups) {
  const since = Date.now() - TEXT_LOG_MS;
  const lines = [];
  for (const { channel, messages } of groups) {
    for (const m of messages) {
      const at = timeOf(m.id);
      if (at < since || (!m.content && !m.attachments)) continue;
      const text = (m.content || "").replace(MEDIA_LINK, "[media link removed]");
      const files = m.attachments ? ` [files: ${m.attachments}]` : "";
      lines.push({ at, text: `[${new Date(at).toISOString()}] #${channel.name}: ${text}${files}\n` });
    }
  }
  lines.sort((a, b) => a.at - b.at);

  const files = [];
  for (const line of lines) {
    if (!files.length || files[files.length - 1].length + line.text.length > FILE_CHARS) files.push("");
    files[files.length - 1] += line.text;
  }
  for (const [i, body] of files.entries()) {
    const e = embed(COLORS.muted).setDescription(
      `🗒️ Text of <@${job.user_id}>'s messages from the last ${config.messageLog.retentionDays} days, saved before deleting them.${files.length > 1 ? ` (${i + 1}/${files.length})` : ""}`
    );
    const ok = await sendLog(client, "serverLog", e, [{ attachment: Buffer.from(body, "utf8"), name: `messages-${job.user_id}-${i + 1}.txt` }]);
    if (!ok) throw new Error("couldn't save the text record, so nothing more was deleted");
  }
}

// --- Deleting -----------------------------------------------------------------------
// Returns true if the message is gone.
async function deleteOne(channel, id) {
  mediaPurge.markDeleting([id]); // keep it out of the delete log
  try {
    await channel.messages.delete(id);
  } catch (err) {
    if (!GONE.has(err.code)) return false;
  }
  q.uncache.run(id);
  return true;
}

// Returns how many of `messages` could not be deleted.
async function deleteInChannel(channel, messages) {
  const wasArchived = channel.isThread() && channel.archived;
  if (wasArchived) {
    try {
      await channel.setArchived(false, "Deleting a member's messages");
    } catch (err) {
      return GONE.has(err.code) ? 0 : messages.length;
    }
  }
  let failed = 0;
  try {
    const ids = messages.map((m) => m.id);
    const bulkFrom = Date.now() - BULK_LIMIT_MS;
    const recent = ids.filter((id) => timeOf(id) > bulkFrom);
    const single = ids.filter((id) => timeOf(id) <= bulkFrom);
    for (let i = 0; i < recent.length; i += 100) {
      const chunk = recent.slice(i, i + 100);
      if (chunk.length === 1) {
        single.push(...chunk);
        continue;
      }
      mediaPurge.markDeleting(chunk);
      try {
        await channel.bulkDelete(chunk);
        for (const id of chunk) q.uncache.run(id);
      } catch {
        single.push(...chunk); // one undeletable message fails the whole batch
      }
    }
    for (const id of single) if (!(await deleteOne(channel, id))) failed++;
  } finally {
    if (wasArchived) await channel.setArchived(true).catch(() => {});
  }
  return failed;
}

// The bot reposts introductions, so search by author doesn't find them.
async function deleteIntros(client, userId, cutoff) {
  let failed = 0;
  for (const intro of q.intros.all(userId)) {
    if (snowflakeAt(intro.created_at) > cutoff) continue; // posted after a rejoin
    try {
      const ignoreGone = (err) => {
        if (!GONE.has(err.code)) throw err;
        return null;
      };
      if (intro.thread_id) {
        const thread = await client.channels.fetch(intro.thread_id).catch(ignoreGone);
        await thread?.delete("Member's messages deleted").catch(ignoreGone);
      }
      const channel = await client.channels.fetch(intro.channel_id).catch(ignoreGone);
      for (const id of intro.message_ids.split(",")) await channel?.messages.delete(id).catch(ignoreGone);
      q.removeIntro.run(userId, intro.kind);
    } catch (err) {
      console.error("Could not delete an introduction:", err.message);
      failed++;
    }
  }
  return failed;
}

async function runJob(client, job) {
  const guild = mainGuild(client);
  if (!guild) throw new Error("server not available");
  const cutoff = BigInt(job.cutoff_id);
  const seen = new Set();
  let deleted = 0;
  let failed = 0;
  let complete = false;

  // Search again after each round, until it turns up nothing new.
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const fresh = [...(await findMessages(client, guild.id, job.user_id, cutoff)).values()].filter((m) => !seen.has(m.id));
    if (fresh.length === 0) {
      complete = true;
      break;
    }
    const byChannel = new Map();
    for (const m of fresh) {
      seen.add(m.id);
      if (!byChannel.has(m.channelId)) byChannel.set(m.channelId, []);
      byChannel.get(m.channelId).push(m);
    }

    const groups = [];
    for (const [channelId, messages] of byChannel) {
      if (isLogChannel(channelId) || q.ticketThread.get(channelId)) continue;
      let channel;
      try {
        channel = await client.channels.fetch(channelId);
      } catch (err) {
        if (GONE.has(err.code)) for (const m of messages) q.uncache.run(m.id);
        else failed += messages.length;
        continue;
      }
      if (!channel?.messages) failed += messages.length;
      else if (!isVerificationThread(channel)) groups.push({ channel, messages });
    }

    await postTextLog(client, job, groups);
    for (const { channel, messages } of groups) {
      const missed = await deleteInChannel(channel, messages);
      failed += missed;
      deleted += messages.length - missed;
    }
  }
  failed += await deleteIntros(client, job.user_id, cutoff);

  if (job.reason === "left" && deleted === 0 && failed === 0 && complete) return; // never posted: nothing to report
  const why = job.reason === "left" ? "They left the server." : `Requested by <@${job.requested_by}>.`;
  const lines = [`🧹 Deleted **${deleted}** message(s) by <@${job.user_id}> (${job.user_id}). ${why}`];
  if (failed) lines.push(`⚠️ **${failed}** couldn't be deleted (system messages, or channels I can't manage).`);
  if (!complete) lines.push("⚠️ There may be more. Run **/delete** again to finish.");
  await sendLog(client, "serverLog", embed(failed || !complete ? COLORS.warn : COLORS.ok).setDescription(lines.join("\n")));
}

// --- /delete --------------------------------------------------------------------------
const denied = (interaction) => interaction.reply({ content: "Only the Owner and Managers can use this.", flags: MessageFlags.Ephemeral });

async function confirm(interaction) {
  if (!canPurge(interaction.member)) return denied(interaction);
  const user = interaction.options.getUser("user");
  if (user.bot) return interaction.reply({ content: "That's a bot. This only works on members.", flags: MessageFlags.Ephemeral });
  return interaction.reply({
    content:
      `⚠️ Permanently delete **every message** ${user} (${user.tag}) has posted in this server? **This can't be undone.**\n` +
      "Their photos' reply threads and their introductions go too. Ticket and verification threads are kept.",
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`purge:yes:${user.id}`).setLabel("Delete everything").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId("purge:no").setLabel("Cancel").setStyle(ButtonStyle.Secondary)
      )
    ],
    allowedMentions: { parse: [] },
    flags: MessageFlags.Ephemeral
  });
}

async function handleButton(interaction) {
  if (!canPurge(interaction.member)) return denied(interaction);
  const [, action, userId] = interaction.customId.split(":");
  if (action !== "yes") return interaction.update({ content: "Cancelled. Nothing was deleted.", components: [] });
  enqueue(interaction.client, userId, "command", { requestedBy: interaction.user.id, cutoffId: interaction.id });
  return interaction.update({
    content: `🧹 Deleting <@${userId}>'s messages in the background. Messages older than 14 days go one at a time, so this can take a while. The result goes to <#${config.channels.serverLog}>.`,
    components: []
  });
}

// --- Joins and leaves --------------------------------------------------------------------
function onJoin(member) {
  if (!member.user.bot && member.guild.id === mainGuild(member.client)?.id) q.rosterAdd.run(member.id);
}

function onLeave(member) {
  if (member.user.bot || member.guild.id !== mainGuild(member.client)?.id) return;
  q.rosterRemove.run(member.id);
  enqueue(member.client, member.id, "left", { cutoffId: leaveCutoff(member.id) });
}

// Catch leaves that happened while the bot was off. Each one is confirmed with
// Discord (10007 = not a member), so a bad member list can't cause a mass wipe.
// The first run only records who is here.
async function checkRoster(client) {
  const guild = mainGuild(client);
  if (!guild) return;
  const known = q.roster.all().map((r) => r.user_id);
  await fetchAllMembers(guild);
  for (const id of known) {
    if (guild.members.cache.has(id)) continue;
    const code = await guild.members.fetch({ user: id, force: true }).then(() => null, (err) => err.code);
    if (code !== 10007 || !q.inRoster.get(id)) continue; // still here, unsure, or already handled by onLeave
    q.rosterRemove.run(id);
    enqueue(client, id, "left", { cutoffId: leaveCutoff(id) });
  }
  for (const m of guild.members.cache.values()) if (!m.user.bot) q.rosterAdd.run(m.id);
}

async function start(client) {
  kick(client); // resume anything a restart cut off
  await checkRoster(client);
}

module.exports = { confirm, handleButton, onJoin, onLeave, start };
