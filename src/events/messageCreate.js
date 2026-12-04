const mediaPurge = require("../lib/mediaPurge");

module.exports = {
  name: "messageCreate",
  async execute(message) {
    if (mediaPurge.isMediaChannel(message.channelId)) mediaPurge.schedule(message);
  }
};
