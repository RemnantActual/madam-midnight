require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { Client, GatewayIntentBits, Collection, Partials } = require("discord.js");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers, // join/leave, role changes, autoroles
    GatewayIntentBits.GuildModeration, // ban/unban events
    GatewayIntentBits.GuildMessages, // edit/delete logs, media purge
    GatewayIntentBits.MessageContent, // message text in edit/delete logs
    GatewayIntentBits.GuildVoiceStates // voice logs
  ],
  partials: [Partials.Channel, Partials.Message, Partials.GuildMember, Partials.User]
});

client.commands = new Collection();
const commandsPath = path.join(__dirname, "commands");
for (const file of fs.readdirSync(commandsPath).filter((f) => f.endsWith(".js"))) {
  const command = require(path.join(commandsPath, file));
  client.commands.set(command.data.name, command);
}

const eventsPath = path.join(__dirname, "events");
for (const file of fs.readdirSync(eventsPath).filter((f) => f.endsWith(".js"))) {
  const event = require(path.join(eventsPath, file));
  const run = (...args) =>
    Promise.resolve(event.execute(...args, client)).catch((err) => console.error(`${event.name} handler error:`, err));
  if (event.once) client.once(event.name, run);
  else client.on(event.name, run);
}

client.on("error", (err) => console.error("Client error event:", err));
client.on("shardError", (err) => console.error("Shard error event:", err));
client.on("warn", (msg) => console.warn("Client warn event:", msg));

client.login(process.env.DISCORD_TOKEN);
