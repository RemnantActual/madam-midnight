const { ChannelType } = require("discord.js");
const config = require("../config");
const db = require("../db/db");
const economy = require("./economy");
const { isVerificationThread } = require("./logChannels");

const L = config.leveling;
const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_MS = L.graceDays * DAY_MS;
const DECAY_FACTOR = 1 - L.decayPercentPerDay / 100;
const VOICE_TICK_MS = 60 * 1000;
const DECAY_SWEEP_MS = 60 * 60 * 1000;

const q = {
  get: db.prepare("SELECT * FROM levels WHERE user_id = ?"),
  ensure: db.prepare("INSERT INTO levels (user_id, xp, level, last_active) VALUES (?, 0, 0, ?) ON CONFLICT(user_id) DO NOTHING"),
  update: db.prepare("UPDATE levels SET xp = ?, level = ?, last_active = ?, last_decay_at = NULL WHERE user_id = ?"),
  setXp: db.prepare("UPDATE levels SET xp = ?, level = ? WHERE user_id = ?"),
  setRewarded: db.prepare("UPDATE levels SET max_level_rewarded = ? WHERE user_id = ?"),
  stale: db.prepare("SELECT * FROM levels WHERE last_active < ? AND xp > 0"),
  decay: db.prepare("UPDATE levels SET xp = ?, level = ?, last_decay_at = ? WHERE user_id = ?"),
  top: db.prepare("SELECT user_id, xp, level FROM levels WHERE xp > 0 ORDER BY xp DESC LIMIT ?"),
  rankOf: db.prepare("SELECT COUNT(*) + 1 AS rank FROM levels WHERE xp > ?")
};

// --- Curve -----------------------------------------------------------------
// XP needed to go from level n-1 to level n (exponential).
function xpForLevel(n) {
  return Math.round(L.curveBase * Math.pow(L.curveGrowth, n - 1));
}

// Total XP needed to reach level n from zero.
function totalForLevel(n) {
  let total = 0;
  for (let i = 1; i <= n; i++) total += xpForLevel(i);
  return total;
}

function levelFromXp(xp) {
  let level = 0;
  let needed = xpForLevel(1);
  let remaining = xp;
  while (remaining >= needed) {
    remaining -= needed;
    level++;
    needed = xpForLevel(level + 1);
  }
  return level;
}

// --- Core ------------------------------------------------------------------
// Pays tributes for every level between max_level_rewarded and newLevel, once.
const rewardLevels = db.transaction((userId, newLevel) => {
  const row = q.get.get(userId);
  let paid = 0;
  for (let lvl = row.max_level_rewarded + 1; lvl <= newLevel; lvl++) {
    const amount = L.tributesPerLevel * lvl;
    economy.add(userId, amount, `Reached level ${lvl}`);
    paid += amount;
  }
  if (newLevel > row.max_level_rewarded) q.setRewarded.run(newLevel, userId);
  return paid;
});

const applyXp = db.transaction((userId, amount) => {
  const now = Date.now();
  q.ensure.run(userId, now);
  const row = q.get.get(userId);
  const xp = Math.max(0, row.xp + amount);
  const level = levelFromXp(xp);
  q.update.run(xp, level, now, userId);
  const paid = level > row.level ? rewardLevels(userId, level) : 0;
  return { before: row.level, after: level, xp, paid };
});

// Give (or with a negative amount, take) XP. Announces level-ups.
async function addXp(member, amount, sourceChannel = null) {
  const result = applyXp(member.id, amount);
  if (result.after > result.before) await announce(member, result, sourceChannel).catch((err) => console.error("Level-up announce failed:", err.message));
  return result;
}

async function announce(member, { after, paid }, sourceChannel) {
  const channel = L.announceChannel
    ? member.client.channels.cache.get(L.announceChannel) || (await member.client.channels.fetch(L.announceChannel).catch(() => null))
    : sourceChannel;
  if (!channel?.isTextBased?.()) return;
  const reward = paid > 0 ? ` You earned ${economy.format(paid)}.` : "";
  await channel.send({ content: `🎉 ${member} reached **level ${after}**!${reward}`, allowedMentions: { users: [member.id] } });
}

// Staff correction: sets xp directly without touching last_active or rewards.
function adjustXp(userId, delta) {
  q.ensure.run(userId, Date.now());
  const row = q.get.get(userId);
  const xp = Math.max(0, row.xp + delta);
  const level = levelFromXp(xp);
  q.setXp.run(xp, level, userId);
  if (level > row.max_level_rewarded) rewardLevels(userId, level);
  return { xp, level };
}

// --- Message XP --------------------------------------------------------------
const lastMessageXp = new Map(); // userId -> timestamp
const excludedChannels = new Set(Object.values(config.introductions || {}).map((i) => i.channelId));

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

async function onMessage(message) {
  if (!message.guild || message.author.bot || message.system) return;
  if (excludedChannels.has(message.channelId)) return;
  if (isVerificationThread(message.channel)) return;
  if (message.channel.type === ChannelType.PrivateThread) return; // support / blackout tickets
  const member = message.member;
  if (!member?.roles.cache.has(config.roles.verified)) return;

  const now = Date.now();
  if (now - (lastMessageXp.get(member.id) || 0) < L.messageCooldownSec * 1000) return;
  lastMessageXp.set(member.id, now);

  await addXp(member, randomInt(L.messageXp[0], L.messageXp[1]), message.channel);
}

// --- Voice XP ---------------------------------------------------------------
function startVoiceTick(client) {
  setInterval(() => {
    for (const guild of client.guilds.cache.values()) {
      const byChannel = new Map();
      for (const state of guild.voiceStates.cache.values()) {
        if (!state.channelId || state.member?.user.bot) continue;
        if (!byChannel.has(state.channelId)) byChannel.set(state.channelId, []);
        byChannel.get(state.channelId).push(state);
      }
      for (const [channelId, states] of byChannel) {
        if (channelId === guild.afkChannelId) continue;
        if (states.length < 2) continue; // alone in a channel earns nothing
        for (const state of states) {
          if (state.selfDeaf || state.serverDeaf || !state.member) continue;
          if (!state.member.roles.cache.has(config.roles.verified)) continue;
          addXp(state.member, L.voiceXpPerMin, null).catch((err) => console.error("Voice XP failed:", err.message));
        }
      }
    }
  }, VOICE_TICK_MS);
}

// --- Decay ------------------------------------------------------------------
// For each member inactive past the grace period, apply one decay step per
// whole day since the later of (grace end, last decay). Idempotent across
// restarts because last_decay_at records how far decay has already run.
function runDecay() {
  const now = Date.now();
  const rows = q.stale.all(now - GRACE_MS);
  const tx = db.transaction(() => {
    for (const row of rows) {
      const from = Math.max(row.last_active + GRACE_MS, row.last_decay_at || 0);
      const days = Math.floor((now - from) / DAY_MS);
      if (days < 1) continue;
      let xp = row.xp * Math.pow(DECAY_FACTOR, days);
      if (xp < 1) xp = 0;
      q.decay.run(xp, levelFromXp(xp), from + days * DAY_MS, row.user_id);
    }
  });
  tx();
}

function startDecay() {
  runDecay();
  setInterval(() => {
    try {
      runDecay();
    } catch (err) {
      console.error("XP decay failed:", err);
    }
  }, DECAY_SWEEP_MS);
}

// --- Queries ----------------------------------------------------------------
function rank(userId) {
  const row = q.get.get(userId) || { xp: 0, level: 0, last_active: null, last_decay_at: null };
  const level = row.level;
  const intoLevel = row.xp - totalForLevel(level);
  const needed = xpForLevel(level + 1);
  return {
    xp: Math.floor(row.xp),
    level,
    intoLevel: Math.floor(intoLevel),
    needed,
    position: row.xp > 0 ? q.rankOf.get(row.xp).rank : null,
    lastActive: row.last_active,
    decayStartsAt: row.last_active ? row.last_active + GRACE_MS : null,
    decaying: Boolean(row.last_active && Date.now() > row.last_active + GRACE_MS)
  };
}

function leaderboard(limit = 10) {
  return q.top.all(limit);
}

module.exports = { xpForLevel, totalForLevel, levelFromXp, addXp, adjustXp, onMessage, startVoiceTick, startDecay, runDecay, rank, leaderboard };
