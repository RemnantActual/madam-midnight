const config = require("../config");
const db = require("../db/db");
const { isLogChannel, isVerificationThread } = require("./logChannels");

const RETENTION_MS = config.messageLog.retentionDays * 24 * 60 * 60 * 1000;
const PRUNE_MS = 60 * 60 * 1000;

const q = {
  upsert: db.prepare(
    `INSERT INTO message_cache (id, channel_id, author_id, author_tag, content, attachments, created_at)
     VALUES (@id, @channel_id, @author_id, @author_tag, @content, @attachments, @created_at)
     ON CONFLICT(id) DO UPDATE SET content = excluded.content, attachments = excluded.attachments`
  ),
  get: db.prepare("SELECT * FROM message_cache WHERE id = ?"),
  remove: db.prepare("DELETE FROM message_cache WHERE id = ?"),
  prune: db.prepare("DELETE FROM message_cache WHERE created_at < ?")
};

function storable(message) {
  return (
    message.guildId &&
    message.author &&
    !message.author.bot &&
    !isLogChannel(message.channelId) &&
    !isVerificationThread(message.channel) // ID material is never stored
  );
}

function save(message) {
  if (!storable(message)) return;
  q.upsert.run({
    id: message.id,
    channel_id: message.channelId,
    author_id: message.author.id,
    author_tag: message.author.tag,
    content: message.content || null,
    attachments: message.attachments.size ? message.attachments.map((a) => a.name).join(", ") : null,
    created_at: message.createdTimestamp
  });
}

function get(id) {
  return q.get.get(id) || null;
}

function remove(id) {
  q.remove.run(id);
}

function startPrune() {
  const run = () => q.prune.run(Date.now() - RETENTION_MS);
  run();
  setInterval(run, PRUNE_MS);
}

module.exports = { save, get, remove, startPrune };
