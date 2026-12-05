const { ActionRowBuilder, MessageFlags, SlashCommandBuilder, StringSelectMenuBuilder } = require("discord.js");
const config = require("../config");
const { isStaff } = require("../lib/permissions");
const verification = require("../lib/verification");
const roleMenu = require("../lib/roleMenu");
const mediaPurge = require("../lib/mediaPurge");
const introductions = require("../lib/introductions");

const INTRO_KINDS = Object.keys(introductions.KINDS); // dom, sub, switch

// Everything /setup can post. Media notices get one entry per media channel.
function choices() {
  return [
    { label: "Verification panel", value: "verify", description: "The panel with the VERIFY button" },
    { label: "Main role menus", value: "roles", description: "Posts in the roles channel" },
    { label: "Kinky role menus", value: "kinky", description: "Posts in the kinky roles channel" },
    ...INTRO_KINDS.map((k) => ({
      label: `${introductions.KINDS[k].label || k} intro template`,
      value: k,
      description: "Posts and pins it in its intro channel"
    })),
    ...config.mediaChannels.map((c) => ({
      label: `Media notice: ${c.minutes}-minute media`,
      value: `media:${c.channelId}`,
      description: "Posts and pins the auto-delete notice"
    }))
  ];
}

function channelIdFor(choice) {
  if (choice.startsWith("media:")) return choice.slice("media:".length);
  if (INTRO_KINDS.includes(choice)) return introductions.KINDS[choice].channelId;
  if (choice === "kinky") return config.channels.kinkyRoles;
  return config.channels[choice];
}

// Posts the chosen panel. Returns the text to show the staff member.
async function post(interaction, choice) {
  const channelId = channelIdFor(choice);
  const channel = channelId ? await interaction.client.channels.fetch(channelId).catch(() => null) : null;
  if (!channel?.isTextBased()) return "I can't find or see that channel. Check config.json and my permissions.";

  const notes = [];
  const pin = (msg, warning) => msg.pin().catch(() => notes.push(warning));
  try {
    if (choice === "verify") {
      await channel.send(verification.buildPanel());
    } else if (choice === "roles" || choice === "kinky") {
      for (const panel of roleMenu.buildPanels(choice === "roles" ? "main" : "kinky")) await channel.send(panel);
    } else if (INTRO_KINDS.includes(choice)) {
      await pin(await channel.send(introductions.buildPanel(choice)), "⚠️ Posted, but I couldn't pin it. Give me Pin Messages, then pin it by hand.");
    } else {
      await pin(
        await channel.send(mediaPurge.buildNotice(channelId)),
        "⚠️ Posted, but I couldn't pin it. Without a pin it will be deleted with everything else. Give me Pin Messages, then pin it by hand."
      );
    }
  } catch (err) {
    console.error(`/setup ${choice} failed:`, err);
    return `Couldn't post in ${channel}: ${err.message}`;
  }
  return [`Posted in ${channel}.`, ...notes].join("\n");
}

module.exports = {
  data: new SlashCommandBuilder().setName("setup").setDescription("Post one of the bot's panels (staff only)."),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({ content: "Only staff can use this.", flags: MessageFlags.Ephemeral });
    }
    const menu = new StringSelectMenuBuilder().setCustomId("setup:pick").setPlaceholder("What do you want to post?").addOptions(choices());
    return interaction.reply({ content: "Pick a panel to post:", components: [new ActionRowBuilder().addComponents(menu)], flags: MessageFlags.Ephemeral });
  },

  async handleSelect(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({ content: "Only staff can use this.", flags: MessageFlags.Ephemeral });
    }
    const choice = interaction.values[0];
    await interaction.update({ content: "Posting…", components: [] });
    const result = await post(interaction, choice);
    return interaction.editReply({ content: result, components: [] });
  }
};
