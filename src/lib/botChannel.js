const { MessageFlags } = require("discord.js");
const config = require("../config");

// Public command results go to config.channels.botMessages. Used there, this
// is a normal reply; anywhere else the result is posted there and the member
// gets a private link. Returns a function that edits the result.
async function respond(interaction, payload) {
  const targetId = config.channels.botMessages;
  if (!targetId || interaction.channelId === targetId) {
    await interaction.reply(payload);
    return (next) => interaction.editReply(next);
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const who = `${interaction.user}`;
  let content = payload.content || `${who} used **/${interaction.commandName}**`;
  if (!content.includes(who)) content = `${who}: ${content}`;

  let message;
  try {
    const channel = await interaction.client.channels.fetch(targetId);
    message = await channel.send({ ...payload, content, allowedMentions: payload.allowedMentions || { parse: [] } });
  } catch (err) {
    // Show the result privately, so nobody loses a bet without seeing it.
    console.error("Could not post in the bot channel:", err.message);
    await interaction.editReply(payload);
    return (next) => interaction.editReply(next);
  }
  await interaction.editReply(`Posted in <#${targetId}>: ${message.url}`).catch(() => {});
  return (next) => message.edit(next);
}

module.exports = { respond };
