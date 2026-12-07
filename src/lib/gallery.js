const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ThreadAutoArchiveDuration } = require("discord.js");
const config = require("../config");
const { isStaff } = require("./permissions");
const mediaPurge = require("./mediaPurge");

// config.galleries: channelIds are [SFW, NSFW]. A member may post with any of
// roleIds, unless they also have one of excludeRoleIds.
const GALLERIES = config.galleries || [];
const WHERE_ID = "gal:where";
const NOTICE_MS = 60 * 1000;

function find(channelId) {
  return GALLERIES.find((g) => g.channelIds.includes(channelId)) || null;
}

function isGallery(channelId) {
  return Boolean(find(channelId));
}

function matches(member, gallery) {
  const has = (id) => member.roles.cache.has(id);
  return gallery.roleIds.some(has) && !gallery.excludeRoleIds.some(has);
}

// Returns true if the post was removed.
async function handleMessage(message) {
  if (!message.guild || message.author.bot || message.system) return false;
  const member = message.member || (await message.guild.members.fetch(message.author.id).catch(() => null));
  if (!member) return false;

  if (!isStaff(member) && !matches(member, find(message.channelId))) {
    mediaPurge.markDeleting([message.id]); // keep it out of the delete log
    await message.delete();
    // Deliberately doesn't say why: that could reveal someone's gender role.
    const notice = await message.channel.send({
      content: `${member}, your post was removed from this channel. Press the button to see where you can post.`,
      components: [
        new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(WHERE_ID).setLabel("Where can I post?").setStyle(ButtonStyle.Primary))
      ],
      allowedMentions: { users: [member.id] }
    }).catch((err) => console.error("Photo channel notice failed:", err.message));
    if (notice) setTimeout(() => notice.delete().catch(() => {}), NOTICE_MS);
    return true;
  }

  if (mediaPurge.hasMedia(message)) {
    await message.startThread({
      name: `${member.displayName}'s post`.slice(0, 100),
      autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
      reason: `Replies to ${member.user.tag}'s post`
    });
  }
  return false;
}

// Private answer: the right channel for this member, SFW or NSFW to match.
async function handleButton(interaction) {
  const here = find(interaction.channelId);
  const index = here ? here.channelIds.indexOf(interaction.channelId) : 0;
  const links = GALLERIES.filter((g) => matches(interaction.member, g)).map((g) => `<#${g.channelIds[index]}>`);
  return interaction.reply({
    content: links.length
      ? `You can post in ${links.join(" or ")}. You can reply in the threads of any photo channel.`
      : `Pick your pronouns in <#${config.channels.roles}> first, then you can post in the matching photo channel.`,
    flags: MessageFlags.Ephemeral
  });
}

// A thread started from a message has that message's id.
async function onPostDeleted(client, message) {
  if (!isGallery(message.channelId)) return;
  const thread = await client.channels.fetch(message.id).catch(() => null);
  if (thread?.isThread()) {
    await thread.delete("The post was deleted").catch((err) => console.error("Could not delete a photo thread:", err.message));
  }
}

module.exports = { WHERE_ID, isGallery, handleMessage, handleButton, onPostDeleted };
