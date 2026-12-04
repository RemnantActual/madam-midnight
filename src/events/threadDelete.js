const config = require("../config");
const verification = require("../lib/verification");

module.exports = {
  name: "threadDelete",
  async execute(thread) {
    if (thread.parentId === config.channels.verify) verification.onThreadDelete(thread);
  }
};
