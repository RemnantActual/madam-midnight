const config = require("../config");

// Post embeds to one of the configured log channels ("serverLog" or
// "ticketLog"). Never throws: a missing channel or permission only prints.
async function sendLog(client, key, embeds) {
  try {
    const id = config.channels[key];
    const channel = client.channels.cache.get(id) || (await client.channels.fetch(id));
    if (!channel?.isTextBased()) return;
    await channel.send({ embeds: Array.isArray(embeds) ? embeds : [embeds], allowedMentions: { parse: [] } });
  } catch (err) {
    console.error(`Could not post to ${key}:`, err.message);
  }
}

function isLogChannel(channelId) {
  return channelId === config.channels.serverLog || channelId === config.channels.ticketLog;
}

// Verification threads hold ID photos: nothing in them is ever logged.
function isVerificationThread(channel) {
  return Boolean(channel?.isThread?.() && channel.parentId === config.channels.verify);
}

module.exports = { sendLog, isLogChannel, isVerificationThread };
