const mediaPurge = require("../lib/mediaPurge");
const messageStore = require("../lib/messageStore");
const blackout = require("../lib/blackout");
const introductions = require("../lib/introductions");
const leveling = require("../lib/leveling");
const gallery = require("../lib/gallery");
const verification = require("../lib/verification");
const bump = require("../lib/bump");

module.exports = {
  name: "messageCreate",
  async execute(message) {
    messageStore.save(message);
    verification.notePost(message);
    if (mediaPurge.isMediaChannel(message.channelId)) {
      mediaPurge.schedule(message);
      await mediaPurge.maybePing(message).catch((err) => console.error("Flash ping failed:", err.message));
    }
    await blackout.checkMessage(message).catch((err) => console.error("Safeword alert failed:", err));
    await bump.handleMessage(message).catch((err) => console.error("Bump handling failed:", err.message));
    if (gallery.isGallery(message.channelId)) {
      const removed = await gallery.handleMessage(message).catch((err) => console.error("Photo channel handling failed:", err.message));
      if (removed) return;
    }
    if (introductions.isIntroChannel(message.channelId)) {
      await introductions.handleMessage(message).catch((err) => console.error("Introduction handling failed:", err));
      return;
    }
    await leveling.onMessage(message).catch((err) => console.error("Message XP failed:", err));
  }
};
