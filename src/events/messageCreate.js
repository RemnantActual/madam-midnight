const mediaPurge = require("../lib/mediaPurge");
const messageStore = require("../lib/messageStore");
const blackout = require("../lib/blackout");

module.exports = {
  name: "messageCreate",
  async execute(message) {
    messageStore.save(message);
    if (mediaPurge.isMediaChannel(message.channelId)) mediaPurge.schedule(message);
    await blackout.checkMessage(message).catch((err) => console.error("Safeword alert failed:", err));
  }
};
