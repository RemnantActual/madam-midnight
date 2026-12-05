const { COLORS, embed, formatDuration } = require("../lib/embeds");
const { sendLog } = require("../lib/logChannels");
const voiceSessions = require("../lib/voiceSessions");
const levelGates = require("../lib/levelGates");
const tempVoice = require("../lib/tempVoice");

function spent(session) {
  if (!session) return "unknown time";
  const d = formatDuration(Date.now() - session.joinedAt);
  return session.sinceRestart ? `${d} (since bot restart)` : d;
}

// Bots can't turn a camera off, so members under the camera level who turn
// theirs on are disconnected from voice and told why. Staff are exempt.
async function enforceCamera(oldState, newState, client) {
  if (!newState.channelId || !newState.selfVideo) return;
  if (oldState.selfVideo && oldState.channelId === newState.channelId) return; // camera was already on here
  const member = newState.member;
  if (!member || member.user.bot || levelGates.meets(member, member.id, "camera")) return;

  const needed = levelGates.REQ.camera;
  const level = levelGates.highestLevel(member.id);
  await newState.disconnect(`Camera needs level ${needed} (member is level ${level})`);
  await member
    .send(`📷 Cameras in voice need **level ${needed}**. You're level ${level}, so you were disconnected. Rejoin with your camera off, and keep chatting to level up!`)
    .catch(() => {});
  await sendLog(
    client,
    "serverLog",
    embed(COLORS.warn).setDescription(`📷 ${member.user} was disconnected from <#${newState.channelId}> for using a camera below level ${needed} (level ${level}).`)
  );
}

module.exports = {
  name: "voiceStateUpdate",
  async execute(oldState, newState, client) {
    await tempVoice.onVoiceUpdate(oldState, newState).catch((err) => console.error("Custom voice channel error:", err.message));
    await enforceCamera(oldState, newState, client).catch((err) => console.error("Camera level check failed:", err.message));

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
