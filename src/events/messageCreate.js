const mediaPurge = require("../lib/mediaPurge");
const messageStore = require("../lib/messageStore");

module.exports = {
  name: "messageCreate",
  async execute(message) {
    messageStore.save(message);
    if (mediaPurge.isMediaChannel(message.channelId)) mediaPurge.schedule(message);
  }
};
