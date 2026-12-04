const { isLogChannel, isVerificationThread } = require("./logChannels");
const mediaPurge = require("./mediaPurge");

// True when a message event must NOT be logged.
function skipMessage(message) {
  if (!message.guildId) return true; // DMs
  if (isLogChannel(message.channelId)) return true;
  if (isVerificationThread(message.channel)) return true; // never risk logging ID material
  if (mediaPurge.isBotDeletion(message.id)) return true;
  if (message.author?.bot) return true;
  return false;
}

function attachmentNames(message) {
  if (!message.attachments?.size) return null;
  return message.attachments.map((a) => a.name).join(", ");
}

module.exports = { skipMessage, attachmentNames };
