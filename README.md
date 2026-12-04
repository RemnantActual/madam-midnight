# Midnight Temptations bot

The Discord bot for **Midnight Temptations**, an 18+ community. It handles four jobs:
- ID-based age verification in private staff threads
- self-role picker menus: DM Status, Gender Identity, Pronouns, Age Range, Sexuality, Relationship Status (plus open/closed dynamic), Timezone, Pings and Dynamic Role
- media channels that delete every message after a set time (5 minutes and 1 minute)
- private support tickets with `/gethelp`
- server logs

## Setup

1. **Discord Developer Portal**
   - In the Bot settings, enable the **Server Members** and **Message Content** intents.
   - Invite the bot with the `bot` and `applications.commands` scopes.
2. **Bot permissions.** Give the bot a role with:
   - Manage Roles, Manage Threads, Create Private Threads, Send Messages in Threads
   - Manage Messages (the media purge and pinning the notice), Read Message History, Embed Links
   - Kick Members, Ban Members, View Audit Log
   - Mention @everyone, @here and All Roles, so the Owner and Staff pings can add those members to private verification threads. Making those two roles mentionable works too.
3. **Role order.** Move the bot's role **above** every role it hands out: Unverified, Verified, every divider role, and every option in the role menus.
4. **Channel permissions**
   - **Verification channel:** Unverified can see it and use the button, but **cannot send messages**. Owner and Staff can see it.
   - **Roles channel:** only Verified members can see it.
5. **`.env`** (gitignored):
   ```
   DISCORD_TOKEN=...
   CLIENT_ID=...
   GUILD_ID=...
   DB_PATH=./data/midnight.sqlite
   ```
6. **Install and run**
   ```
   npm install
   npm run deploy-commands
   ```
   Then start the bot with `bot.bat`, or with `npm run pm2:start`.
7. **Post the panels.** Run each of these once, as Owner or Staff:
   - `/setup verify`
   - `/setup roles` (posts 2 messages, since Discord allows 5 menus per message. After changing menus in `config.json`, delete the old panel messages and run it again.)
   - `/setup media` (once per media channel: pick 5-minute or 1-minute)

All channel and role IDs live in `config.json`. So do:
- `verification.threadDeleteHours`: how long a closed verification thread stays before it is deleted
- `mediaChannels`: each media channel and its minutes

## How verification works

1. **Joining.** A new member gets **UNVERIFIED (DNI)** and the Verification Status divider.
2. **VERIFY.** Pressing VERIFY opens a private thread with the member, Owner and Staff. One thread per member: pressing VERIFY again links back to the open thread.
3. **ACCEPT.** Owner, Staff or an admin presses ACCEPT. The member gets **VERIFIED** and every divider in `roles.verifiedDividers`, and loses UNVERIFIED. Each time the bot starts, it also gives any missing dividers to members who are already verified.
4. **DENY.** DENY offers three actions. Each one asks for a reason, which the member gets by DM.
   - **Retry:** the member can verify again.
   - **Kick:** the member is removed from the server and can rejoin.
   - **Ban:** the member is banned.
5. **After either decision:**
   - Every photo or attachment in the thread is deleted immediately.
   - The thread is locked, then deleted after `threadDeleteHours`. The deletion still happens after a bot restart.
   - The outcome goes to the ticket log channel, **without** any images.

## Support tickets

Anyone can run `/gethelp` (with an optional topic) in a text channel. It opens a private thread in that channel with the member, Owner and Staff. Each member can have one open ticket at a time. The member or any staff member can press **CLOSE**, which locks and archives the thread. Openings and closings go to the ticket log channel.

The bot needs **Create Private Threads** in any channel where members can use `/gethelp`.

## Logs (server log channel)

The bot logs these events:
- joins, with account age
- leaves and kicks, with the member's roles
- bans and unbans
- voice joins, leaves and moves, with the channel names and the time spent
- message edits and deletes, including bulk deletes
- role and nickname changes on members
- channels created, deleted or updated: name, topic, category, slowmode, age restriction, and permission changes per role or member (allowed, denied, reset)
- roles created, deleted or updated: name, colour, permissions, hoist, mentionable

Messages inside verification threads are **never** logged. The media channels' automatic deletions aren't logged either.
