const { PermissionFlagsBits } = require("discord.js");
const config = require("../config");

const STAFF_ROLE_KEYS = ["owner", "manager", "moderator", "staff"];

// Owner, Manager, Moderator or Staff role, or the Administrator permission.
function isStaff(member) {
  if (!member) return false;
  if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  const roles = member.roles?.cache;
  return Boolean(roles && STAFF_ROLE_KEYS.some((k) => config.roles[k] && roles.has(config.roles[k])));
}

// Owner or Manager role, or Administrator: may wipe a member's messages.
function canPurge(member) {
  if (!member) return false;
  if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  return Boolean(member.roles?.cache && ["owner", "manager"].some((k) => member.roles.cache.has(config.roles[k])));
}

module.exports = { isStaff, canPurge };
