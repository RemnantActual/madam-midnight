const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder
} = require("discord.js");
const config = require("../config");
const db = require("../db/db");
const economy = require("./economy");
const { COLORS, embed, clip } = require("./embeds");
const { isStaff } = require("./permissions");
const { fetchAllMembers } = require("./members");

// Check-ins: Verified members confirm they're okay at least once per window.
// Every custom ID starts with "chk:". Times are epoch ms.
//
// Rule for every handler: respond to the interaction (reply / update /
// deferUpdate / showModal) before any Discord network call. Sync DB work
// before the ack is fine. Everything after the ack is best-effort.

const C = config.checkIns || {};
const DEFAULT_HOURS = C.intervalHours || 24;
const SWEEP_MS = (C.sweepMinutes || 60) * 60 * 1000;
const REWARD = C.rewardTributes || 0;
const HOUR_MS = 60 * 60 * 1000;
const MAX_HOURS = 8760;
const MAX_POKE_BUTTONS = 20; // 4 rows of 5; the 5th row holds Done

const q = {
  status: db.prepare("SELECT * FROM checkin_status WHERE user_id = ?"),
  allStatus: db.prepare("SELECT * FROM checkin_status"),
  ensure: db.prepare("INSERT INTO checkin_status (user_id) VALUES (?) ON CONFLICT(user_id) DO NOTHING"),
  setLast: db.prepare("UPDATE checkin_status SET last_checkin_at = ? WHERE user_id = ?"),
  setReward: db.prepare("UPDATE checkin_status SET last_reward_at = ? WHERE user_id = ?"),
  setInterval: db.prepare("UPDATE checkin_status SET interval_hours = ? WHERE user_id = ?"),
  insertCheckin: db.prepare(
    "INSERT INTO checkins (user_id, mentally, spiritually, physically, food_water, notes, checked_in_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ),
  recent: db.prepare("SELECT checked_in_at FROM checkins WHERE user_id = ? ORDER BY checked_in_at DESC LIMIT 15"),
  lastAlert: db.prepare("SELECT * FROM missed_checkin_alerts WHERE user_id = ? ORDER BY alerted_at DESC, id DESC LIMIT 1"),
  getAlert: db.prepare("SELECT * FROM missed_checkin_alerts WHERE id = ?"),
  insertAlert: db.prepare("INSERT INTO missed_checkin_alerts (user_id, alerted_at, window_started_at) VALUES (?, ?, ?)"),
  setAlertMessage: db.prepare("UPDATE missed_checkin_alerts SET channel_id = ?, message_id = ? WHERE id = ?"),
  insertPoke: db.prepare("INSERT INTO poke_dms (user_id, channel_id, message_id, created_at) VALUES (?, ?, ?, ?)"),
  pokesFor: db.prepare("SELECT * FROM poke_dms WHERE user_id = ?"),
  deletePokes: db.prepare("DELETE FROM poke_dms WHERE user_id = ?")
};

// --- Shared window math ---------------------------------------------------------
// The one place the window is decided. Use it everywhere so nothing drifts.
function effectiveIntervalHours(row) {
  return row?.interval_hours !== null && row?.interval_hours !== undefined ? row.interval_hours : DEFAULT_HOURS;
}

function hasVerified(member) {
  const id = config.roles.verified;
  if (!member || !id) return false;
  if (member.roles?.cache) return member.roles.cache.has(id);
  return Array.isArray(member.roles) && member.roles.includes(id); // raw API member (select menus)
}

// Live Discord roles: Verified members only, never bots.
function appliesTo(member) {
  if (!member || member.user?.bot) return false;
  return hasVerified(member);
}

// Where a member stands right now. `member` may be null (no join-time fallback then).
function standing(member, row, now = Date.now()) {
  const hours = effectiveIntervalHours(row);
  const lastCheckin = row?.last_checkin_at ?? null;
  const last = lastCheckin ?? member?.joinedTimestamp ?? null;
  const msSince = last === null ? Infinity : now - last;
  return {
    hours,
    custom: row?.interval_hours !== null && row?.interval_hours !== undefined,
    last,
    lastCheckin,
    lastIsCheckin: lastCheckin !== null,
    msSince,
    overdue: msSince >= hours * HOUR_MS
  };
}

const ts = (ms, style = "R") => `<t:${Math.floor(ms / 1000)}:${style}>`;

function statusLine(row) {
  const s = standing(null, row);
  const due = s.lastCheckin !== null ? ts(s.lastCheckin + s.hours * HOUR_MS) : "now";
  return `Check-in: every ${s.hours}h (${s.custom ? "custom" : "server default"}) — next due ${due}`;
}

function windowLine(row) {
  const hours = effectiveIntervalHours(row);
  const custom = row?.interval_hours !== null && row?.interval_hours !== undefined;
  return `Check-in window: **${hours}h** (${custom ? "custom" : "server default"})`;
}

// "5h ago", "3d ago" (from 48h), or "never checked in".
function agoLabel(s, now = Date.now()) {
  if (!s.lastIsCheckin) return "never checked in";
  const h = Math.floor((now - s.lastCheckin) / HOUR_MS);
  return h >= 48 ? `${Math.floor(h / 24)}d ago` : `${h}h ago`;
}

function channelIdFor(kind) {
  const ch = config.channels;
  if (kind === "checkins") return ch.checkins || ch.adminAlerts || ch.staff;
  return ch.adminAlerts || ch.staff;
}

async function fetchChannel(client, id) {
  if (!id) return null;
  return client.channels.cache.get(id) || (await client.channels.fetch(id).catch(() => null));
}

function homeGuild(client) {
  return client.guilds.cache.get(process.env.GUILD_ID) || client.guilds.cache.first();
}

// --- Member side ----------------------------------------------------------------
const FIELDS = [
  { id: "physically", label: "Physically?", style: TextInputStyle.Short, max: 200 },
  { id: "mentally", label: "Mentally?", style: TextInputStyle.Short, max: 200 },
  { id: "spiritually", label: "Spiritually?", style: TextInputStyle.Short, max: 200 },
  { id: "food_water", label: "Have you drank water/ate food?", style: TextInputStyle.Short, max: 200 },
  { id: "notes", label: "Anything else?", style: TextInputStyle.Paragraph, max: 1000 }
];

// One global ID, so the menu command and the DM button open the same modal.
function buildModal() {
  return new ModalBuilder()
    .setCustomId("chk:modal")
    .setTitle("Check-in")
    .addComponents(
      FIELDS.map((f) =>
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId(f.id).setLabel(f.label).setStyle(f.style).setRequired(false).setMaxLength(f.max)
        )
      )
    );
}

// Records the check-in and pays the reward at most once per window (1h floor).
const recordTx = db.transaction((userId, a, now = Date.now()) => {
  q.ensure.run(userId);
  q.setLast.run(now, userId);
  q.insertCheckin.run(userId, a.mentally, a.spiritually, a.physically, a.food_water, a.notes, now);
  const row = q.status.get(userId);
  if (REWARD <= 0) return { rewarded: 0, nextRewardAt: null, row };
  const gap = Math.max(1, effectiveIntervalHours(row)) * HOUR_MS;
  if (!row.last_reward_at || now - row.last_reward_at >= gap) {
    economy.add(userId, REWARD, "Check-in reward");
    q.setReward.run(now, userId);
    return { rewarded: REWARD, nextRewardAt: now + gap, row: q.status.get(userId) };
  }
  return { rewarded: 0, nextRewardAt: row.last_reward_at + gap, row };
});

async function handleCheckinModal(interaction) {
  const answers = {};
  for (const f of FIELDS) answers[f.id] = interaction.fields.getTextInputValue(f.id)?.trim() || null;
  const result = recordTx(interaction.user.id, answers);

  const lines = ["Check-in recorded. Stay safe out there."];
  if (result.rewarded) lines.push(`+${economy.format(result.rewarded)}`);
  else if (result.nextRewardAt) lines.push(`Next check-in reward ${ts(result.nextRewardAt)}`);
  lines.push(`-# ${statusLine(result.row)}`);
  const content = lines.join("\n");

  // Ack first: edit the DM in place, or reply to /checkin.
  if (interaction.isFromMessage()) await interaction.update({ content, embeds: [], components: [] });
  else await interaction.reply({ content, flags: MessageFlags.Ephemeral });

  try {
    const channel = await fetchChannel(interaction.client, channelIdFor("checkins"));
    if (!channel?.isTextBased()) return;
    const e = embed(COLORS.ok).setDescription(`✅ <@${interaction.user.id}> checked in.`);
    const given = FIELDS.filter((f) => answers[f.id]);
    if (given.length === 0) e.addFields({ name: "Details", value: "(no details given)" });
    for (const f of given) e.addFields({ name: f.label, value: clip(answers[f.id]), inline: f.id !== "notes" });
    await channel.send({ embeds: [e], allowedMentions: { parse: [] } });
  } catch (err) {
    console.error("Could not post check-in:", err.message);
  }
}

// --- Poke (reminder DM) ---------------------------------------------------------
async function sendPokeDm(user, note = null) {
  try {
    const lines = ["Reminder: please check in when you get a chance — hit the button below, or run `/checkin`."];
    if (note) lines.push("", `Note from staff: ${note}`);
    const msg = await user.send({
      content: lines.join("\n"),
      components: [
        new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("chk:open").setLabel("Check in now").setStyle(ButtonStyle.Success))
      ]
    });
    q.insertPoke.run(user.id, msg.channelId, msg.id, Date.now());
    return true;
  } catch (err) {
    console.error(`Could not DM check-in reminder to ${user?.id}:`, err.message);
    return false;
  }
}

async function pokeById(client, userId, note) {
  const user = await client.users.fetch(userId).catch(() => null);
  return user ? sendPokeDm(user, note) : false;
}

// Deletes stale reminder DMs: rows first, then the messages (best-effort).
async function clearPokes(client, userId) {
  const rows = q.pokesFor.all(userId);
  q.deletePokes.run(userId);
  for (const row of rows) {
    const channel = await client.channels.fetch(row.channel_id).catch(() => null);
    await channel?.messages?.delete(row.message_id).catch(() => {});
  }
}

// --- Sweep ----------------------------------------------------------------------
let sweeping = false;

async function alertMissed(client, member, s) {
  const now = Date.now();
  const previous = q.lastAlert.get(member.id);
  const alertId = Number(q.insertAlert.run(member.id, now, s.last).lastInsertRowid);

  if (previous?.channel_id && previous.message_id) {
    const old = await client.channels.fetch(previous.channel_id).catch(() => null);
    await old?.messages?.delete(previous.message_id).catch(() => {});
  }
  await clearPokes(client, member.id);

  const channel = await fetchChannel(client, channelIdFor("alerts"));
  if (!channel?.isTextBased()) return console.error("Missed check-in alert: no alerts channel I can see.");
  const last = s.lastIsCheckin ? ts(s.lastCheckin) : "never";
  const msg = await channel.send({
    content: `Missed check-in: <@${member.id}> has not checked in for over ${s.hours}h (last check-in: ${last}).`,
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`chk:apoke:${alertId}`).setLabel("👉 Poke to check in").setStyle(ButtonStyle.Primary)
      )
    ],
    allowedMentions: { parse: [] }
  });
  q.setAlertMessage.run(msg.channelId, msg.id, alertId);
}

async function runSweep(client) {
  if (sweeping) return;
  sweeping = true;
  try {
    const guild = homeGuild(client);
    if (!guild) return;
    const members = await fetchAllMembers(guild);
    const now = Date.now();
    for (const member of members.values()) {
      if (!appliesTo(member)) continue;
      const s = standing(member, q.status.get(member.id), now);
      if (!s.overdue) continue;
      const lastAlert = q.lastAlert.get(member.id);
      if (lastAlert && now - lastAlert.alerted_at < s.hours * HOUR_MS) continue;
      await alertMissed(client, member, s).catch((err) => console.error(`Missed check-in alert for ${member.id} failed:`, err.message));
    }
  } catch (err) {
    console.error("Check-in sweep failed:", err);
  } finally {
    sweeping = false;
  }
}

function start(client) {
  runSweep(client);
  setInterval(() => runSweep(client), SWEEP_MS);
}

// --- Admin panel ----------------------------------------------------------------
function pickerRow() {
  return new ActionRowBuilder().addComponents(
    new UserSelectMenuBuilder().setCustomId("chk:pick").setPlaceholder("Pick an agent").setMinValues(1).setMaxValues(1)
  );
}

const overviewButton = () => new ButtonBuilder().setCustomId("chk:overview").setLabel("Show overview (all agents)").setStyle(ButtonStyle.Secondary);
const doneButton = () => new ButtonBuilder().setCustomId("chk:done").setLabel("Done").setStyle(ButtonStyle.Secondary);

function buildPanel() {
  return {
    content: "**Check-ins.** Pick an agent, or show everyone.",
    embeds: [],
    components: [pickerRow(), new ActionRowBuilder().addComponents(overviewButton(), doneButton())],
    flags: MessageFlags.Ephemeral
  };
}

// `eligible`: true / false / null (unknown, e.g. member not cached).
function agentView(userId, { eligible = null, notice = null } = {}) {
  const row = q.status.get(userId);
  const recent = q.recent.all(userId);
  const lines = [`<@${userId}>`, windowLine(row)];
  if (eligible === false) lines.push("⚠️ Check-ins don't apply to them (not Verified, or a bot).");
  lines.push("", "**Last check-ins**");
  if (recent.length === 0) lines.push("*(none yet)*");
  else for (const r of recent) lines.push(`• ${ts(r.checked_in_at, "f")} (${ts(r.checked_in_at)})`);

  return {
    content: notice || "",
    embeds: [embed(COLORS.brand).setTitle("Check-ins").setDescription(lines.join("\n"))],
    components: [
      pickerRow(),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`chk:setint:${userId}`).setLabel("Set interval").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`chk:poke:${userId}`).setLabel("👉 Poke").setStyle(ButtonStyle.Success),
        overviewButton(),
        doneButton()
      )
    ],
    allowedMentions: { parse: [] }
  };
}

function eligibleFromCache(guild, userId) {
  const member = guild?.members.cache.get(userId);
  return member ? appliesTo(member) : null;
}

async function showOverview(interaction) {
  await interaction.deferUpdate();
  const guild = interaction.guild || homeGuild(interaction.client);
  const members = await fetchAllMembers(guild);
  const now = Date.now();
  const statusById = new Map(q.allStatus.all().map((r) => [r.user_id, r]));

  const entries = [];
  for (const member of members.values()) {
    if (!appliesTo(member)) continue;
    entries.push({ member, s: standing(member, statusById.get(member.id), now) });
  }
  entries.sort((a, b) => Number(b.s.overdue) - Number(a.s.overdue) || b.s.msSince - a.s.msSince);
  const overdue = entries.filter((e) => e.s.overdue);

  const lines = entries.map(({ member, s }) =>
    s.overdue ? `🔴 <@${member.id}> — ${agoLabel(s, now)} (window ${s.hours}h)` : `🟢 <@${member.id}> — last ${ts(s.lastCheckin)}`
  );
  let description = "";
  for (let i = 0; i < lines.length; i++) {
    const more = `\n…and ${lines.length - i} more`;
    if (description.length + lines[i].length + 1 + more.length > 4000) {
      description += more;
      break;
    }
    description += (description ? "\n" : "") + lines[i];
  }

  const header = [`**Check-in overview:** ${entries.length} agent(s), ${overdue.length} overdue.`];
  if (overdue.length === 0) header.push("✅ No one is overdue");
  else if (overdue.length > MAX_POKE_BUTTONS) header.push(`(showing ${MAX_POKE_BUTTONS} of ${overdue.length})`);

  const buttons = overdue.slice(0, MAX_POKE_BUTTONS).map(({ member, s }) =>
    new ButtonBuilder()
      .setCustomId(`chk:ovpoke:${member.id}`)
      .setLabel(`👉 ${member.user.username} — ${agoLabel(s, now)}`.slice(0, 80))
      .setStyle(ButtonStyle.Primary)
  );
  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) rows.push(new ActionRowBuilder().addComponents(buttons.slice(i, i + 5)));
  rows.push(new ActionRowBuilder().addComponents(doneButton()));

  return interaction.editReply({
    content: header.join("\n"),
    embeds: [embed(COLORS.brand).setTitle("All agents").setDescription(description || "*(no eligible members)*")],
    components: rows,
    allowedMentions: { parse: [] }
  });
}

// Swaps only the button with `customId`, leaving every other component as it was.
function swapButton(message, customId, label, style) {
  return message.components.map((row) => {
    const builder = ActionRowBuilder.from(row);
    for (const c of builder.components) {
      if (c.data?.custom_id === customId && c.data.type === ComponentType.Button) {
        c.setLabel(label.slice(0, 80)).setStyle(style).setDisabled(true);
      }
    }
    return builder;
  });
}

function denyNonStaff(interaction) {
  if (isStaff(interaction.member)) return null;
  return interaction.reply({ content: "Only staff can use this.", flags: MessageFlags.Ephemeral });
}

// --- Dispatch -------------------------------------------------------------------
async function handleButton(interaction) {
  const [, action, arg] = interaction.customId.split(":");

  // Member-facing: the DM's "Check in now" button.
  if (action === "open") return interaction.showModal(buildModal());

  const denied = denyNonStaff(interaction);
  if (denied) return denied;

  if (action === "done") {
    await interaction.deferUpdate();
    return interaction.deleteReply().catch(() => interaction.editReply({ content: "Closed.", embeds: [], components: [] }));
  }

  if (action === "overview") return showOverview(interaction);

  if (action === "setint") {
    return interaction.showModal(
      new ModalBuilder()
        .setCustomId(`chk:setintm:${arg}`)
        .setTitle("Set check-in interval")
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId("hours")
              .setLabel("Hours")
              .setPlaceholder(`Blank = show current · clear = default (${DEFAULT_HOURS}h) · 1–${MAX_HOURS}`)
              .setStyle(TextInputStyle.Short)
              .setRequired(false)
              .setMaxLength(10)
          )
        )
    );
  }

  if (action === "poke") {
    return interaction.showModal(
      new ModalBuilder()
        .setCustomId(`chk:pokem:${arg}`)
        .setTitle("Poke to check in")
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId("note").setLabel("Note (optional)").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500)
          )
        )
    );
  }

  if (action === "ovpoke") {
    await interaction.deferUpdate();
    const ok = await pokeById(interaction.client, arg, null);
    const components = ok
      ? swapButton(interaction.message, interaction.customId, "✅ Poked", ButtonStyle.Success)
      : swapButton(interaction.message, interaction.customId, "❌ Poke failed (DMs closed)", ButtonStyle.Danger);
    return interaction.editReply({ components });
  }

  if (action === "apoke") {
    const alert = q.getAlert.get(Number(arg));
    if (!alert) return interaction.reply({ content: "That alert no longer exists.", flags: MessageFlags.Ephemeral });
    await interaction.deferUpdate();
    const ok = await pokeById(interaction.client, alert.user_id, null);
    const who = interaction.member?.displayName || interaction.user.username;
    const components = ok
      ? swapButton(interaction.message, interaction.customId, `Poked by ${who}`, ButtonStyle.Success)
      : swapButton(interaction.message, interaction.customId, "❌ Poke failed (DMs closed)", ButtonStyle.Danger);
    return interaction.editReply({ components });
  }
}

async function handleSelect(interaction) {
  const denied = denyNonStaff(interaction);
  if (denied) return denied;
  const user = interaction.users.first();
  if (!user) return interaction.deferUpdate();
  const member = interaction.members?.get(user.id);
  const eligible = user.bot ? false : member ? hasVerified(member) : false;
  return interaction.update(agentView(user.id, { eligible }));
}

async function handleModal(interaction) {
  const [, action, arg] = interaction.customId.split(":");
  if (action === "modal") return handleCheckinModal(interaction);

  const denied = denyNonStaff(interaction);
  if (denied) return denied;

  if (action === "setintm") {
    const raw = interaction.fields.getTextInputValue("hours").trim().toLowerCase();
    let notice;
    if (raw === "") {
      notice = `Current: ${windowLine(q.status.get(arg))}.`;
    } else if (raw === "clear") {
      q.ensure.run(arg);
      q.setInterval.run(null, arg);
      notice = `Reset <@${arg}> to the server default (${DEFAULT_HOURS}h).`;
    } else if (/^\d+$/.test(raw) && Number(raw) >= 1 && Number(raw) <= MAX_HOURS) {
      q.ensure.run(arg);
      q.setInterval.run(Number(raw), arg);
      notice = `Set <@${arg}>'s check-in window to ${Number(raw)}h.`;
    } else {
      return interaction.reply({ content: `Enter a whole number from 1 to ${MAX_HOURS}, \`clear\`, or leave it blank.`, flags: MessageFlags.Ephemeral });
    }
    const view = agentView(arg, { eligible: eligibleFromCache(interaction.guild, arg), notice });
    if (interaction.isFromMessage()) return interaction.update(view);
    return interaction.reply({ ...view, flags: MessageFlags.Ephemeral });
  }

  if (action === "pokem") {
    const note = interaction.fields.getTextInputValue("note")?.trim() || null;
    await interaction.deferUpdate();
    const ok = await pokeById(interaction.client, arg, note);
    const notice = ok ? `Poked <@${arg}>.` : `Could not DM <@${arg}>.`;
    return interaction.editReply(agentView(arg, { eligible: eligibleFromCache(interaction.guild, arg), notice }));
  }
}

module.exports = {
  effectiveIntervalHours,
  appliesTo,
  standing,
  statusLine,
  agoLabel,
  recordTx,
  buildModal,
  buildPanel,
  sendPokeDm,
  runSweep,
  start,
  handleButton,
  handleSelect,
  handleModal
};
