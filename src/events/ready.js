const verification = require("../lib/verification");
const mediaPurge = require("../lib/mediaPurge");
const voiceSessions = require("../lib/voiceSessions");
const messageStore = require("../lib/messageStore");

module.exports = {
  name: "clientReady",
  once: true,
  async execute(client) {
    console.log(`Logged in as ${client.user.tag}`);
    voiceSessions.seed(client);
    verification.startSweep(client);
    mediaPurge.start(client);
    messageStore.startPrune();
  }
};
