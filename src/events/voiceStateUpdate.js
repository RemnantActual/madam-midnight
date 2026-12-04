const { COLORS, embed, formatDuration } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const voiceSessions = require("../lib/voiceSessions");

function spent(session) {
  if (!session) return "unknown time";
  const d = formatDuration(Date.now() - session.joinedAt);
  return session.sinceRestart ? `${d} (since bot restart)` : d;
}

module.exports = {
  name: "voiceStateUpdate",
  async execute(oldState, newState, client) {
    const from = oldState.channelId;
    const to = newState.channelId;
    if (from === to) return; // mute/deafen/stream changes
    const member = newState.member || oldState.member;
    const user = member?.user;
    if (!user || user.bot) return;

    let e;
    if (!from) {
      voiceSessions.start(user.id, to);
      e = embed(COLORS.ok).setDescription(`🔊 ${user} **joined** <#${to}>`);
    } else if (!to) {
      const s = voiceSessions.end(user.id);
      e = embed(COLORS.muted).setDescription(`🔇 ${user} **left** <#${from}> after **${spent(s)}**`);
    } else {
      const s = voiceSessions.end(user.id);
      voiceSessions.start(user.id, to);
      e = embed(COLORS.info).setDescription(`🔀 ${user} **moved** <#${from}> → <#${to}> (**${spent(s)}** in <#${from}>)`);
    }
    e.setAuthor({ name: user.tag, iconURL: user.displayAvatarURL() }).setFooter({ text: `ID: ${user.id}` });
    await sendLog(client, "serverLog", e);
  }
};
