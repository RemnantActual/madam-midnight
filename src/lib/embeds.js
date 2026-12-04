const { EmbedBuilder } = require("discord.js");

const COLORS = {
  brand: 0x8b0a3a, // deep crimson
  ok: 0x2ecc71,
  bad: 0xe74c3c,
  warn: 0xf1c40f,
  info: 0x5865f2,
  muted: 0x95a5a6
};

function embed(color = COLORS.brand) {
  return new EmbedBuilder().setColor(color).setTimestamp();
}

// Clip text to an embed field's 1024-char limit.
function clip(text, max = 1024) {
  if (!text) return "*(empty)*";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function formatDuration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${sec}s`;
  return `${sec}s`;
}

module.exports = { COLORS, embed, clip, formatDuration };
