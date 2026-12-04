const { ChannelType, PermissionsBitField } = require("discord.js");

// "SendMessages" -> "Send Messages"
function permName(flag) {
  return flag.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/V A D/, "VAD");
}

function permList(bits) {
  return new PermissionsBitField(bits).toArray().map(permName).join(", ");
}

function targetLabel(guild, id, type) {
  // type 0 = role, 1 = member
  if (type === 1) return `<@${id}>`;
  if (id === guild.id) return "@everyone";
  return `<@&${id}>`;
}

// Compare two channels' permission overwrites. Returns one text block per
// role/member whose overwrite changed, in Noctaly-style wording.
function overwriteChanges(oldCh, newCh) {
  const guild = newCh.guild;
  const before = oldCh.permissionOverwrites?.cache ?? new Map();
  const after = newCh.permissionOverwrites?.cache ?? new Map();
  const ids = new Set([...before.keys(), ...after.keys()]);
  const blocks = [];

  for (const id of ids) {
    const o = before.get(id);
    const n = after.get(id);
    const type = (n || o).type;
    const oAllow = o?.allow.bitfield ?? 0n;
    const oDeny = o?.deny.bitfield ?? 0n;
    const nAllow = n?.allow.bitfield ?? 0n;
    const nDeny = n?.deny.bitfield ?? 0n;
    if (oAllow === nAllow && oDeny === nDeny && Boolean(o) === Boolean(n)) continue;

    const allowed = nAllow & ~oAllow;
    const denied = nDeny & ~oDeny;
    const reset = (oAllow | oDeny) & ~(nAllow | nDeny); // back to "inherit" (/)

    const lines = [targetLabel(guild, id, type)];
    if (!o) lines[0] += " *(overwrite added)*";
    if (!n) lines[0] += " *(overwrite removed)*";
    if (allowed) lines.push(`✅ **Allowed:** ${permList(allowed)}`);
    if (denied) lines.push(`❌ **Denied:** ${permList(denied)}`);
    if (reset) lines.push(`➖ **Reset:** ${permList(reset)}`);
    blocks.push(lines.join("\n"));
  }
  return blocks;
}

const TYPE_NAMES = {
  [ChannelType.GuildText]: "Text channel",
  [ChannelType.GuildVoice]: "Voice channel",
  [ChannelType.GuildCategory]: "Category",
  [ChannelType.GuildAnnouncement]: "Announcement channel",
  [ChannelType.GuildStageVoice]: "Stage channel",
  [ChannelType.GuildForum]: "Forum",
  [ChannelType.GuildMedia]: "Media channel"
};

function channelTypeName(channel) {
  return TYPE_NAMES[channel.type] || "Channel";
}

// Simple property changes on a channel, as "Name: old → new" lines.
function channelPropertyChanges(o, n) {
  const lines = [];
  const show = (v) => (v === null || v === undefined || v === "" ? "*(none)*" : `${v}`);
  const cmp = (label, a, b, fmt = show) => {
    if (a !== b) lines.push(`**${label}:** ${fmt(a)} → ${fmt(b)}`);
  };
  cmp("Name", o.name, n.name);
  cmp("Topic", o.topic, n.topic, (v) => (v ? `${v}`.slice(0, 300) : "*(none)*"));
  cmp("Category", o.parentId, n.parentId, (v) => (v ? `<#${v}>` : "*(none)*"));
  cmp("Age-restricted", o.nsfw, n.nsfw, (v) => (v ? "Yes" : "No"));
  cmp("Slowmode", o.rateLimitPerUser, n.rateLimitPerUser, (v) => (v ? `${v}s` : "Off"));
  cmp("Bitrate", o.bitrate, n.bitrate, (v) => (v ? `${v / 1000}kbps` : "*(none)*"));
  cmp("User limit", o.userLimit, n.userLimit, (v) => (v ? `${v}` : "Unlimited"));
  return lines;
}

function roleColor(role) {
  return role.color ? `#${role.color.toString(16).padStart(6, "0")}` : "Default";
}

function rolePropertyChanges(o, n) {
  const lines = [];
  if (o.name !== n.name) lines.push(`**Name:** ${o.name} → ${n.name}`);
  if (o.color !== n.color) lines.push(`**Colour:** ${roleColor(o)} → ${roleColor(n)}`);
  if (o.hoist !== n.hoist) lines.push(`**Shown separately:** ${o.hoist ? "Yes" : "No"} → ${n.hoist ? "Yes" : "No"}`);
  if (o.mentionable !== n.mentionable) lines.push(`**Mentionable:** ${o.mentionable ? "Yes" : "No"} → ${n.mentionable ? "Yes" : "No"}`);
  if (o.icon !== n.icon || o.unicodeEmoji !== n.unicodeEmoji) lines.push("**Icon** changed");
  const added = n.permissions.bitfield & ~o.permissions.bitfield;
  const removed = o.permissions.bitfield & ~n.permissions.bitfield;
  if (added) lines.push(`✅ **Permissions granted:** ${permList(added)}`);
  if (removed) lines.push(`❌ **Permissions removed:** ${permList(removed)}`);
  return lines;
}

module.exports = { overwriteChanges, channelPropertyChanges, channelTypeName, rolePropertyChanges, roleColor, permList };
