const fs = require("fs");
const path = require("path");

const raw = fs.readFileSync(path.join(__dirname, "..", "config.json"), "utf8");
module.exports = JSON.parse(raw);
