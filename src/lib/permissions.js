const { PermissionFlagsBits } = require("discord.js");
const config = require("../config");

// Owner role, Staff role, or the Administrator permission.
function isStaff(member) {
  if (!member) return false;
  if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  const roles = member.roles?.cache;
  return Boolean(roles && (roles.has(config.roles.owner) || roles.has(config.roles.staff)));
}

module.exports = { isStaff };
