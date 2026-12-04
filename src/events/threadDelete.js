const config = require("../config");
const verification = require("../lib/verification");
const support = require("../lib/support");

module.exports = {
  name: "threadDelete",
  async execute(thread) {
    if (thread.parentId === config.channels.verify) verification.onThreadDelete(thread);
    else support.onThreadDelete(thread);
  }
};
