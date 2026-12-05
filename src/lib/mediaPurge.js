const config = require("../config");
const { COLORS, embed } = require("./embeds");

// channelId -> lifetime in ms, from config.mediaChannels
const LIFETIMES = new Map(config.mediaChannels.map((c) => [c.channelId, c.minutes * 60 * 1000]));
const SWEEP_MS = 60 * 1000;
const BULK_LIMIT_MS = 14 * 24 * 60 * 60 * 1000 - 60 * 1000; // bulkDelete refuses messages older than 14 days

const timers = new Map(); // messageId -> timeout
const botDeleting = new Set(); // ids the bot is deleting; the delete log skips these

function isMediaChannel(channelId) {
  return LIFETIMES.has(channelId);
}

function isBotDeletion(messageId) {
  return botDeleting.has(messageId);
}

function markDeleting(ids) {
  for (const id of ids) botDeleting.add(id);
  setTimeout(() => ids.forEach((id) => botDeleting.delete(id)), 30 * 1000);
}

function minutesLabel(minutes) {
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

function buildNotice(channelId) {
  const minutes = config.mediaChannels.find((c) => c.channelId === channelId).minutes;
  const e = embed(COLORS.warn)
    .setTitle(`⏳ ${minutes}-Minute Media`)
    .setDescription(
      `**EVERY message in this channel is automatically deleted after ${minutesLabel(minutes)}.**\n\nThat includes pictures, videos, links and text, no exceptions. Don't post anything you want to keep.`
    );
  return { embeds: [e] };
}

async function deleteOne(channel, id) {
  timers.delete(id);
  let msg = channel.messages.cache.get(id);
  if (!msg) msg = await channel.messages.fetch(id).catch(() => null);
  if (!msg || msg.pinned) return;
  markDeleting([id]);
  await msg.delete().catch((err) => {
    if (err.code !== 10008) console.error("Media purge delete failed:", err.message); // 10008 = already gone
  });
}

function schedule(message) {
  const lifetime = LIFETIMES.get(message.channelId);
  if (lifetime === undefined || message.pinned || timers.has(message.id)) return;
  const delay = Math.max(0, message.createdTimestamp + lifetime - Date.now());
  timers.set(message.id, setTimeout(() => deleteOne(message.channel, message.id).catch(() => {}), delay));
}

// Walk one channel: delete anything past its lifetime, schedule the rest.
async function sweepChannel(client, channelId, lifetime) {
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased()) return;

  const now = Date.now();
  const expiredBulk = [];
  const expiredOld = [];
  let before;
  for (;;) {
    const batch = await channel.messages.fetch({ limit: 100, before });
    if (batch.size === 0) break;
    for (const msg of batch.values()) {
      if (msg.pinned) continue;
      const age = now - msg.createdTimestamp;
      if (age < lifetime) schedule(msg);
      else if (age < BULK_LIMIT_MS) expiredBulk.push(msg.id);
      else expiredOld.push(msg.id);
    }
    before = batch.last().id;
    if (batch.size < 100) break;
  }

  for (let i = 0; i < expiredBulk.length; i += 100) {
    const chunk = expiredBulk.slice(i, i + 100);
    markDeleting(chunk);
    for (const id of chunk) {
      clearTimeout(timers.get(id));
      timers.delete(id);
    }
    if (chunk.length === 1) await channel.messages.delete(chunk[0]).catch(() => {});
    else await channel.bulkDelete(chunk, true).catch((err) => console.error("Media bulk delete failed:", err.message));
  }
  for (const id of expiredOld) {
    markDeleting([id]);
    await channel.messages.delete(id).catch(() => {});
  }
}

// --- Flash Pings -----------------------------------------------------------------
// A picture or video in a media channel pings config.mediaPings.roleId, at most
// once per channel per cooldown. The ping is deleted with everything else.
const PING = config.mediaPings || {};
const PING_COOLDOWN_MS = (PING.cooldownSeconds ?? 10) * 1000;
const lastPing = new Map(); // channelId -> timestamp

function hasMedia(message) {
  const isMedia = (type) => /^(image|video)\//i.test(type || "");
  if (message.attachments.some((a) => isMedia(a.contentType) || /\.(png|jpe?g|gif|webp|mp4|mov|webm)$/i.test(a.name || ""))) return true;
  return message.embeds.some((e) => e.image || e.video || e.thumbnail || ["image", "gifv", "video"].includes(e.data?.type));
}

async function maybePing(message) {
  if (!PING.roleId || !isMediaChannel(message.channelId)) return;
  if (message.author.bot || message.system || !hasMedia(message)) return;
  const now = Date.now();
  if (now - (lastPing.get(message.channelId) || 0) < PING_COOLDOWN_MS) return;
  lastPing.set(message.channelId, now);
  const minutes = LIFETIMES.get(message.channelId) / 60000;
  await message.channel.send({
    content: `<@&${PING.roleId}> new post in this channel ⏳ (deleted after ${minutesLabel(minutes)})`,
    allowedMentions: { roles: [PING.roleId] }
  });
}

function start(client) {
  const run = () => {
    for (const [channelId, lifetime] of LIFETIMES) {
      sweepChannel(client, channelId, lifetime).catch((err) => console.error(`Media sweep error in ${channelId}:`, err.message));
    }
  };
  run();
  setInterval(run, SWEEP_MS);
}

module.exports = { buildNotice, schedule, start, isMediaChannel, isBotDeletion, markDeleting, maybePing, hasMedia };
