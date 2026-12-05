// Discord rate-limits "fetch every member" (gateway opcode 8) to about once
// per 30 seconds per guild. Several features need the full list (startup
// backfills, the check-in sweep, Blackout), so they all go through here:
// - one fetch in flight per guild; concurrent callers share it
// - after a full fetch the cache stays current via the GuildMembers intent,
//   so callers within FRESH_MS get the cache with no request at all
// - a rate-limited fetch waits the time Discord asks for and retries

const FRESH_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 4;

const lastFull = new Map(); // guildId -> timestamp of last successful full fetch
const inflight = new Map(); // guildId -> Promise<Collection>

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Seconds Discord asked us to wait, or null if this isn't a rate limit.
function retryAfterSeconds(err) {
  const fromData = err?.data?.retry_after ?? err?.retryAfter;
  if (typeof fromData === "number") return fromData;
  const match = /rate limited\. Retry after ([\d.]+) seconds/i.exec(err?.message || "");
  return match ? Number(match[1]) : null;
}

async function fetchWithRetry(guild) {
  for (let attempt = 1; ; attempt++) {
    try {
      const members = await guild.members.fetch();
      lastFull.set(guild.id, Date.now());
      return members;
    } catch (err) {
      const wait = retryAfterSeconds(err);
      if (wait === null || attempt >= MAX_ATTEMPTS) throw err;
      await sleep(Math.ceil((wait + 1) * 1000));
    }
  }
}

// Every member of the guild (a Collection, like guild.members.fetch()).
async function fetchAllMembers(guild) {
  if (Date.now() - (lastFull.get(guild.id) || 0) < FRESH_MS) return guild.members.cache;
  if (!inflight.has(guild.id)) {
    inflight.set(
      guild.id,
      fetchWithRetry(guild).finally(() => inflight.delete(guild.id))
    );
  }
  return inflight.get(guild.id);
}

module.exports = { fetchAllMembers, retryAfterSeconds };
