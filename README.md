# Midnight Temptations bot

The Discord bot for **Midnight Temptations**, a 21+ community. It handles four jobs:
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
   - Create Public Threads (photo channels and introductions)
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
- `verification.idleCloseHours`: how long a verification stays open if the member posts nothing (0 turns this off)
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

If the member posts nothing in the thread for `idleCloseHours` (2), the ticket closes by itself and they can press VERIFY again. Any post by the member, even one they delete, turns this off for that ticket.

## Photo channels

`galleries` in `config.json` lists the photo channels (`channelIds` is SFW, then NSFW). Posting a photo or video opens a thread for replies, and anyone who can see the channel can reply there. Deleting the post deletes its thread.

A member can post if they have one of `roleIds` and none of `excludeRoleIds`. Staff can always post. Other posts are removed, and a **Where can I post?** button privately links the right channel. The bot enforces this, so nothing is removed while it's offline. Verified members need **Send Messages** and **Send Messages in Threads** in these channels, and not **Create Public Threads**.

## Deleting a member's messages

`/delete` (Owner, Manager or Administrator) permanently deletes everything a member has posted, after a confirmation. Paste a user ID for someone who already left. The same wipe runs when a member leaves, is kicked or is banned, including while the bot is off (it checks at startup).

- **Also deleted:** their introductions, and the reply threads on their photos.
- **Kept:** log channels, and verification, support and Blackout threads.
- **Record:** the text of their last `messageLog.retentionDays` days goes to the server log as a file first, without media.
- **Speed:** messages older than 14 days are deleted one at a time. The wipe runs in the background and resumes after a restart.

The bot needs **View Channel**, **Read Message History**, **Manage Messages** and **Manage Threads** in every channel.

## Where bot messages go

- **Level-ups:** `leveling.announceChannel`.
- **`/gamble`, `/rank`, `/leaderboard` and `/tributes`:** `channels.botMessages`. Used elsewhere, the result is posted there and the member gets a private link.
- **Auctions:** `auctions.channel`, unless staff pick another channel.

## Support tickets

Anyone can run `/gethelp` (with an optional topic) in a text channel. It opens a private thread in that channel with the member, Owner and Staff. Each member can have one open ticket at a time. The member or any staff member can press **CLOSE**, which locks and archives the thread. Openings and closings go to the ticket log channel.

The bot needs **Create Private Threads** in any channel where members can use `/gethelp`.

## Check-ins

Verified members run `/checkin` to let staff know they're okay. The form asks four optional questions; leaving all of them blank still counts. Each check-in posts to `channels.checkins` and pays `checkIns.rewardTributes` at most once per window.

- **Window:** `checkIns.intervalHours` (default 24). Staff can set a per-member override.
- **Sweep:** every `checkIns.sweepMinutes` (default 60) the bot looks for Verified members past their window. Members who never checked in are measured from when they joined. Each one gets one alert in `channels.adminAlerts`, with a **Poke** button that DMs them a reminder. There's no repeat alert until another window has passed.
- **`/checkins` (staff):** pick a member to see their last 15 check-ins, set their interval (`clear` resets it), or poke them with a note. **Show overview** lists everyone, overdue first, with a poke button each.
- **Channels:** both channels fall back to `channels.staff` while they're `null`. Check-ins carry members' personal notes, so keep these channels **private to staff**.

## Custom voice channels

A Verified member who joins the hub voice channel (`tempVoice.hubChannelId`) gets their own voice channel in the same category and is moved into it. Its permissions copy the category, so it stays Verified-only and staff can always get in. The channel's text chat has a control panel:
- **Basics:** rename (Discord allows 2 renames every 10 minutes), user limit, lock or unlock (no one new can join), hide or unhide.
- **Access:** **Permit** lets someone in even when it's locked or hidden. **Block** kicks someone and bars them. **Reset** clears either.
- **Ownership:** **Kick** someone out, or **Transfer** the channel to someone. If the owner leaves, anyone inside can **Claim** it.

Only the owner or staff can use the controls (except Claim). Joining the hub again moves an owner back to their existing channel, and creating one has a `createCooldownSec` cooldown. A channel is deleted `graceSeconds` (120) after the last person leaves. Custom channels are left out of the channel create, update and delete logs, but voice joins and leaves are still logged.

The bot needs **Manage Channels**, **Move Members** and **Manage Permissions** (Manage Roles) in the hub's category.

## Flash Pings

When someone posts a picture or video in a media channel, the bot pings the Flash Pings role (`mediaPings.roleId`) in that channel. It pings at most once per channel every `mediaPings.cooldownSeconds` (10), and the ping is deleted along with the post. Members opt in from the Kinky Pings menu. After changing menus, delete the old kinky panel messages and repost them with `/setup`.

## Bump reminders

When someone runs DISBOARD's `/bump` in any channel the bot can see, they earn `bump.rewardTributes` (25). After `bump.intervalMinutes` (120), the bot pings Bumper Ping (`bump.roleId`) once in `bump.channelId`. Discord doesn't let bots run other bots' commands, so a person has to do the bump.

The timer survives restarts. At startup the bot also looks for a missed bump in the last 50 messages of the bump channel. It needs **View Channel**, **Send Messages**, **Read Message History** and **Mention All Roles** there.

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
