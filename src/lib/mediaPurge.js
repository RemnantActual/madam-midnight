const config = require("../config");
const { COLORS, embed } = require("./embeds");

const LIFETIME_MS = config.mediaPurge.minutes * 60 * 1000;
const SWEEP_MS = 60 * 1000;
const BULK_LIMIT_MS = 14 * 24 * 60 * 60 * 1000 - 60 * 1000; // bulkDelete refuses messages older than 14 days

const timers = new Map(); // messageId -> timeout
const botDeleting = new Set(); // ids the bot is deleting; the delete log skips these

function isMediaChannel(channelId) {
  return channelId === config.channels.media;
}

function isBotDeletion(messageId) {
  return botDeleting.has(messageId);
}

function markDeleting(ids) {
  for (const id of ids) botDeleting.add(id);
  setTimeout(() => ids.forEach((id) => botDeleting.delete(id)), 30 * 1000);
}

function buildNotice() {
  const e = embed(COLORS.warn)
    .setTitle("⏳ 5-Minute Media")
    .setDescription(
      `**EVERY message in this channel is automatically deleted after ${config.mediaPurge.minutes} minutes.**\n\nThat includes pictures, videos, links and text, no exceptions. Don't post anything you want to keep.`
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
  if (!isMediaChannel(message.channelId) || message.pinned || timers.has(message.id)) return;
  const delay = Math.max(0, message.createdTimestamp + LIFETIME_MS - Date.now());
  timers.set(message.id, setTimeout(() => deleteOne(message.channel, message.id).catch(() => {}), delay));
}

// Walk the whole channel: delete anything past its lifetime, schedule the rest.
async function sweep(client) {
  const channel = await client.channels.fetch(config.channels.media).catch(() => null);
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
      if (now - msg.createdTimestamp < LIFETIME_MS) schedule(msg);
      else if (now - msg.createdTimestamp < BULK_LIMIT_MS) expiredBulk.push(msg.id);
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

function start(client) {
  const run = () => sweep(client).catch((err) => console.error("Media sweep error:", err.message));
  run();
  setInterval(run, SWEEP_MS);
}

module.exports = { buildNotice, schedule, start, isMediaChannel, isBotDeletion, markDeleting };
