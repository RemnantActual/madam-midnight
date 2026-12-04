// Best-effort "who did it" lookups in the server audit log. Needs the
// View Audit Log permission; returns null when nothing recent matches.
async function findRecent(guild, type, match, windowMs = 15000) {
  try {
    const logs = await guild.fetchAuditLogs({ type, limit: 6 });
    return logs.entries.find((e) => Date.now() - e.createdTimestamp < windowMs && match(e)) || null;
  } catch {
    return null;
  }
}

module.exports = { findRecent };
