const config = require("../config");
const db = require("../db/db");
const economy = require("./economy");

// Bots can't run /bump themselves, so this watches for DISBOARD's success
// message and pings config.bump.roleId when the next bump is due.
const BUMP = config.bump || {};
const DISBOARD_ID = "302050872383242240";
const BUMP_COMMAND = "</bump:947088344167366698>"; // clickable in Discord
const INTERVAL_MS = (BUMP.intervalMinutes ?? 120) * 60 * 1000;
const REWARD = BUMP.rewardTributes ?? 0;
const SWEEP_MS = 30 * 1000;

const q = {
  get: db.prepare("SELECT * FROM bump_state WHERE id = 1"),
  save: db.prepare(
    `INSERT INTO bump_state (id, last_message_id, bumped_at, user_id, reminded_at) VALUES (1, ?, ?, ?, NULL)
     ON CONFLICT(id) DO UPDATE SET last_message_id = excluded.last_message_id, bumped_at = excluded.bumped_at,
       user_id = excluded.user_id, reminded_at = NULL`
  ),
  reminded: db.prepare("UPDATE bump_state SET reminded_at = ? WHERE id = 1 AND last_message_id = ?")
};

// The image is the same in every language; the text is a fallback.
function isBump(message) {
  if (message.author?.id !== DISBOARD_ID) return false;
  return message.embeds.some((e) => e.image?.url?.includes("bot-command-image-bump") || /bump done/i.test(e.description || ""));
}

// Saves the bump and pays for it. False if it (or a newer one) was already counted.
const record = db.transaction((message, userId) => {
  const last = q.get.get();
  if (last && BigInt(message.id) <= BigInt(last.last_message_id)) return false;
  q.save.run(message.id, message.createdTimestamp, userId);
  if (userId && REWARD > 0) economy.add(userId, REWARD, "Server bump");
  return true;
});

async function handleMessage(message) {
  if (!BUMP.channelId || !message.guildId || !isBump(message)) return;
  if (process.env.GUILD_ID && message.guildId !== process.env.GUILD_ID) return;
  const userId = message.interactionMetadata?.user?.id ?? null;
  if (!record(message, userId)) return;

  const next = Math.floor((message.createdTimestamp + INTERVAL_MS) / 1000);
  const thanks = userId ? `Thanks for bumping, <@${userId}>!` : "Thanks for the bump!";
  const reward = userId && REWARD > 0 ? ` You earned ${economy.format(REWARD)}.` : "";
  await message.channel.send({ content: `${thanks}${reward} Next bump: <t:${next}:R>.`, allowedMentions: { parse: [] } });
}

// Count a bump made in the bump channel while the bot was off.
async function catchUp(client) {
  const channel = await client.channels.fetch(BUMP.channelId);
  const recent = await channel.messages.fetch({ limit: 50 });
  const newest = [...recent.values()].filter(isBump).sort((a, b) => b.createdTimestamp - a.createdTimestamp)[0];
  if (newest) await handleMessage(newest);
}

let sweeping = false;
let lastError = null; // a failing reminder retries every sweep; log each error once

async function sweep(client) {
  const state = q.get.get();
  if (sweeping || !state || state.reminded_at || Date.now() < state.bumped_at + INTERVAL_MS) return;
  sweeping = true;
  try {
    const channel = await client.channels.fetch(BUMP.channelId);
    await channel.send({
      content: `<@&${BUMP.roleId}> Time to bump! Use ${BUMP_COMMAND}${REWARD > 0 ? ` to earn ${economy.format(REWARD)}` : ""}.`,
      allowedMentions: { roles: [BUMP.roleId] }
    });
    q.reminded.run(Date.now(), state.last_message_id); // no-op if someone bumped meanwhile
    lastError = null;
  } catch (err) {
    if (err.message !== lastError) console.error("Bump reminder failed, will keep retrying:", err.message);
    lastError = err.message;
  } finally {
    sweeping = false;
  }
}

async function start(client) {
  if (!BUMP.channelId || !BUMP.roleId) return;
  await catchUp(client).catch((err) => console.error("Bump catch-up failed:", err.message));
  await sweep(client);
  setInterval(() => sweep(client), SWEEP_MS);
}

module.exports = { isBump, handleMessage, start, sweep };
