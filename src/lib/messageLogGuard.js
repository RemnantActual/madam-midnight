const { isLogChannel, isVerificationThread } = require("./logChannels");
const mediaPurge = require("./mediaPurge");
const messageStore = require("./messageStore");

// What we know about a message: from discord.js's in-memory cache if it has
// it, else from the stored copy (survives restarts), else null.
function snapshot(message) {
  if (!message.partial && message.author) {
    return {
      authorId: message.author.id,
      authorTag: message.author.tag,
      bot: message.author.bot,
      content: message.content,
      attachments: message.attachments?.size ? message.attachments.map((a) => a.name).join(", ") : null
    };
  }
  const row = messageStore.get(message.id);
  if (!row) return null;
  return { authorId: row.author_id, authorTag: row.author_tag, bot: false, content: row.content, attachments: row.attachments };
}

// True when a message event must NOT be logged.
function skipMessage(message, snap) {
  if (!message.guildId) return true; // DMs
  if (isLogChannel(message.channelId)) return true;
  if (isVerificationThread(message.channel)) return true; // never risk logging ID material
  if (mediaPurge.isBotDeletion(message.id)) return true;
  if (snap?.bot) return true;
  return false;
}

module.exports = { skipMessage, snapshot };
