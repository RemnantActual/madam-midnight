// userId -> { channelId, joinedAt, sinceRestart }
const sessions = new Map();

function seed(client) {
  for (const guild of client.guilds.cache.values()) {
    for (const state of guild.voiceStates.cache.values()) {
      if (state.channelId) sessions.set(state.id, { channelId: state.channelId, joinedAt: Date.now(), sinceRestart: true });
    }
  }
}

function start(userId, channelId) {
  sessions.set(userId, { channelId, joinedAt: Date.now(), sinceRestart: false });
}

// Ends the user's session and returns it (or null if the bot never saw it start).
function end(userId) {
  const s = sessions.get(userId) || null;
  sessions.delete(userId);
  return s;
}

module.exports = { seed, start, end };
