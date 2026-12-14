const verification = require("../lib/verification");
const mediaPurge = require("../lib/mediaPurge");
const voiceSessions = require("../lib/voiceSessions");
const messageStore = require("../lib/messageStore");
const dividerBackfill = require("../lib/dividerBackfill");
const leveling = require("../lib/leveling");
const auctions = require("../lib/auctions");
const startingBalance = require("../lib/startingBalance");
const gambling = require("../lib/gambling");
const checkins = require("../lib/checkins");
const tempVoice = require("../lib/tempVoice");
const memberPurge = require("../lib/memberPurge");
const bump = require("../lib/bump");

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
    checkins.start(client);
    tempVoice.start(client);
    bump.start(client).catch((err) => console.error("Bump reminders failed to start:", err.message));
    gambling.refundHeld();
    memberPurge.start(client).catch((err) => console.error("Member roster check failed:", err.message));
    dividerBackfill.run(client).catch((err) => console.error("Divider backfill error:", err.message));
    startingBalance.run(client).catch((err) => console.error("Starting balance backfill error:", err.message));
  }
};
