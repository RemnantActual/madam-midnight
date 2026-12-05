const verification = require("../lib/verification");
const mediaPurge = require("../lib/mediaPurge");
const voiceSessions = require("../lib/voiceSessions");
const messageStore = require("../lib/messageStore");
const dividerBackfill = require("../lib/dividerBackfill");
const leveling = require("../lib/leveling");
const auctions = require("../lib/auctions");

module.exports = {
  name: "clientReady",
  once: true,
  async execute(client) {
    console.log(`Logged in as ${client.user.tag}`);
    voiceSessions.seed(client);
    verification.startSweep(client);
    mediaPurge.start(client);
    messageStore.startPrune();
    leveling.startVoiceTick(client);
    leveling.startDecay();
    auctions.start(client);
    dividerBackfill.run(client).catch((err) => console.error("Divider backfill error:", err.message));
  }
};
