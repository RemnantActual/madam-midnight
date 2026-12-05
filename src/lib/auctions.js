const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } = require("discord.js");
const config = require("../config");
const db = require("../db/db");
const economy = require("./economy");
const { COLORS, embed } = require("./embeds");
const levelGates = require("./levelGates");

const ANTI_SNIPE_MS = (config.auctions.antiSnipeSeconds || 0) * 1000;
const SWEEP_MS = 30 * 1000;
const timers = new Map(); // auctionId -> timeout

const q = {
  insert: db.prepare(
    `INSERT INTO auctions (channel_id, item, description, image_url, start_bid, min_increment, ends_at, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ),
  setMessage: db.prepare("UPDATE auctions SET message_id = ? WHERE id = ?"),
  get: db.prepare("SELECT * FROM auctions WHERE id = ?"),
  remove: db.prepare("DELETE FROM auctions WHERE id = ?"),
  open: db.prepare("SELECT * FROM auctions WHERE status = 'open'"),
  due: db.prepare("SELECT * FROM auctions WHERE status = 'open' AND ends_at <= ?"),
  bid: db.prepare("UPDATE auctions SET top_bidder = ?, top_bid = ?, ends_at = ? WHERE id = ?"),
  close: db.prepare("UPDATE auctions SET status = ? WHERE id = ? AND status = 'open'")
};

function minNextBid(a) {
  return a.top_bid ? a.top_bid + a.min_increment : a.start_bid;
}

function buildEmbed(a) {
  const ended = a.status !== "open";
  const e = embed(ended ? COLORS.muted : COLORS.brand).setTitle(`🔨 Auction #${a.id}: ${a.item}`.slice(0, 256));
  const lines = [];
  if (a.description) lines.push(a.description, "");
  if (a.status === "open") {
    lines.push(
      a.top_bidder ? `**Top bid:** ${economy.format(a.top_bid)} by <@${a.top_bidder}>` : `**Starting bid:** ${economy.format(a.start_bid)}`,
      `**Next bid:** at least ${economy.format(minNextBid(a))}`,
      `**Ends:** <t:${Math.floor(a.ends_at / 1000)}:R> (<t:${Math.floor(a.ends_at / 1000)}:f>)`
    );
    if (ANTI_SNIPE_MS) lines.push(`*A bid in the last ${Math.round(ANTI_SNIPE_MS / 60000) || 1} minute(s) extends the auction.*`);
    lines.push("", `Your ${economy.NAME} are held when you bid and returned if you're outbid.`);
    if (levelGates.REQ.auctions) lines.push(`*Bidding needs level ${levelGates.REQ.auctions}+.*`);
  } else if (a.status === "ended") {
    lines.push(a.top_bidder ? `🏆 **Won by <@${a.top_bidder}>** for ${economy.format(a.top_bid)}` : "Ended with no bids.");
  } else {
    lines.push("❌ This auction was cancelled. Any held bid was refunded.");
  }
  e.setDescription(lines.join("\n"));
  if (a.image_url) e.setImage(a.image_url);
  return e;
}

function buildRow(a) {
  const disabled = a.status !== "open";
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`auc:quick:${a.id}`)
      .setLabel(disabled ? "Closed" : `Bid ${minNextBid(a).toLocaleString("en-US")}`)
      .setEmoji("🪙")
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder().setCustomId(`auc:bid:${a.id}`).setLabel("Custom bid").setStyle(ButtonStyle.Primary).setDisabled(disabled)
  );
}

async function refreshMessage(client, a) {
  if (!a.message_id) return;
  const channel = await client.channels.fetch(a.channel_id).catch(() => null);
  const msg = await channel?.messages.fetch(a.message_id).catch(() => null);
  await msg?.edit({ embeds: [buildEmbed(a)], components: [buildRow(a)] }).catch(() => {});
}

async function staffNotice(client, content) {
  const channel = await client.channels.fetch(config.channels.staff).catch(() => null);
  await channel?.send({ content, allowedMentions: { parse: [] } }).catch(() => {});
}

function schedule(client, a) {
  clearTimeout(timers.get(a.id));
  const delay = Math.max(0, a.ends_at - Date.now());
  if (delay > 2 ** 31 - 1) return; // setTimeout can't wait that long; the sweep will catch it
  timers.set(
    a.id,
    setTimeout(() => close(client, a.id).catch((err) => console.error(`Closing auction #${a.id} failed:`, err)), delay)
  );
}

// --- Start / cancel ------------------------------------------------------------
// Interaction attachment URLs expire, so the picture is re-uploaded with the
// auction message and the embed points at it via attachment://.
async function create(client, { channel, item, description, image, startBid, increment, durationMinutes, createdBy }) {
  const endsAt = Date.now() + durationMinutes * 60 * 1000;
  const fileName = image ? `item${(image.name.match(/\.(png|jpe?g|gif|webp)$/i) || [".png"])[0].toLowerCase()}` : null;
  const imageRef = fileName ? `attachment://${fileName}` : null;
  const id = Number(q.insert.run(channel.id, item, description, imageRef, startBid, increment, endsAt, createdBy, Date.now()).lastInsertRowid);
  const a = q.get.get(id);
  try {
    const msg = await channel.send({
      embeds: [buildEmbed(a)],
      components: [buildRow(a)],
      files: image ? [{ attachment: image.url, name: fileName }] : [],
      allowedMentions: { parse: [] }
    });
    q.setMessage.run(msg.id, id);
  } catch (err) {
    q.remove.run(id);
    throw err;
  }
  schedule(client, q.get.get(id));
  return q.get.get(id);
}

const cancelTx = db.transaction((id) => {
  const a = q.get.get(id);
  if (!a || a.status !== "open") return null;
  q.close.run("cancelled", id);
  if (a.top_bidder) economy.add(a.top_bidder, a.top_bid, `Refund: auction #${id} cancelled`);
  return q.get.get(id);
});

async function cancel(client, id, staffUser) {
  const a = cancelTx(id);
  if (!a) return null;
  clearTimeout(timers.get(id));
  timers.delete(id);
  await refreshMessage(client, a);
  await staffNotice(client, `❌ Auction #${id} (**${a.item}**) was cancelled by ${staffUser}.${a.top_bidder ? ` <@${a.top_bidder}>'s bid of ${economy.format(a.top_bid)} was refunded.` : ""}`);
  return a;
}

// --- Bidding -------------------------------------------------------------------
// Returns { ok, error?, auction?, outbid? }. One transaction: check, take the
// new bid, refund the previous top bidder, record.
const bidTx = db.transaction((id, userId, amount) => {
  const a = q.get.get(id);
  if (!a || a.status !== "open" || a.ends_at <= Date.now()) return { ok: false, error: "This auction has ended." };
  if (a.top_bidder === userId) return { ok: false, error: "You're already the top bidder." };
  const min = minNextBid(a);
  if (!Number.isInteger(amount) || amount < min) return { ok: false, error: `Your bid must be at least ${economy.format(min)}.` };
  if (!economy.spend(userId, amount, `Bid on auction #${id}`)) {
    return { ok: false, error: `You don't have enough. You have ${economy.format(economy.balance(userId))}.` };
  }
  if (a.top_bidder) economy.add(a.top_bidder, a.top_bid, `Refund: outbid on auction #${id}`);
  const now = Date.now();
  const endsAt = ANTI_SNIPE_MS && a.ends_at - now < ANTI_SNIPE_MS ? now + ANTI_SNIPE_MS : a.ends_at;
  q.bid.run(userId, amount, endsAt, id);
  return { ok: true, auction: q.get.get(id), outbid: a.top_bidder ? { userId: a.top_bidder, amount: a.top_bid } : null, extended: endsAt !== a.ends_at };
});

// Members under the auction level can't bid (staff skip this).
function levelBlock(interaction) {
  if (levelGates.meets(interaction.member, interaction.user.id, "auctions")) return null;
  return interaction.reply({
    content: `You need to be **level ${levelGates.REQ.auctions}** to bid in auctions. You're level ${levelGates.highestLevel(interaction.user.id)}.`,
    flags: MessageFlags.Ephemeral
  });
}

async function placeBid(interaction, id, amount) {
  const blocked = levelBlock(interaction);
  if (blocked) return blocked;
  const result = bidTx(id, interaction.user.id, amount);
  if (!result.ok) return interaction.reply({ content: result.error, flags: MessageFlags.Ephemeral });
  const a = result.auction;
  if (result.extended) schedule(interaction.client, a);
  await refreshMessage(interaction.client, a);
  await interaction.reply({
    content: `✅ You're the top bidder on **${a.item}** with ${economy.format(amount)}.${result.extended ? " The auction was extended." : ""}`,
    flags: MessageFlags.Ephemeral
  });

  if (result.outbid) {
    const text = `You were outbid on **${a.item}** (auction #${a.id}). Your ${economy.format(result.outbid.amount)} were returned. Bid again: ${interaction.message?.url || ""}`;
    const user = await interaction.client.users.fetch(result.outbid.userId).catch(() => null);
    const dmed = user && (await user.send(text).catch(() => null));
    if (!dmed) {
      await interaction.channel
        ?.send({ content: `<@${result.outbid.userId}> ${text}`, allowedMentions: { users: [result.outbid.userId] } })
        .catch(() => {});
    }
  }
}

async function handleButton(interaction) {
  const [, action, rawId] = interaction.customId.split(":");
  const id = Number(rawId);
  const a = q.get.get(id);
  if (!a || a.status !== "open") return interaction.reply({ content: "This auction has ended.", flags: MessageFlags.Ephemeral });

  if (action === "quick") return placeBid(interaction, id, minNextBid(a));

  if (action === "bid") {
    const blocked = levelBlock(interaction);
    if (blocked) return blocked;
    const modal = new ModalBuilder()
      .setCustomId(`auc:bidmodal:${id}`)
      .setTitle(`Bid on #${id}`.slice(0, 45))
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId("amount")
            .setLabel(`Amount (min ${minNextBid(a)}, you have ${economy.balance(interaction.user.id)})`.slice(0, 45))
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMaxLength(12)
        )
      );
    return interaction.showModal(modal);
  }
}

async function handleModal(interaction) {
  const [, , rawId] = interaction.customId.split(":");
  const raw = interaction.fields.getTextInputValue("amount").replace(/[,\s]/g, "");
  const amount = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(amount)) return interaction.reply({ content: "Enter a whole number.", flags: MessageFlags.Ephemeral });
  return placeBid(interaction, Number(rawId), amount);
}

// --- Closing -------------------------------------------------------------------
async function close(client, id) {
  const a = q.get.get(id);
  if (!a || a.status !== "open") return;
  if (a.ends_at > Date.now()) return schedule(client, a); // extended since the timer was set
  if (q.close.run("ended", id).changes === 0) return;
  timers.delete(id);
  const done = q.get.get(id);
  await refreshMessage(client, done);

  const channel = await client.channels.fetch(done.channel_id).catch(() => null);
  if (done.top_bidder) {
    await channel
      ?.send({
        content: `🏆 <@${done.top_bidder}> won **${done.item}** for ${economy.format(done.top_bid)}! Staff will be in touch to deliver it.`,
        allowedMentions: { users: [done.top_bidder] }
      })
      .catch(() => {});
    await staffNotice(client, `🏆 Auction #${id} (**${done.item}**) ended. Winner: <@${done.top_bidder}> for ${economy.format(done.top_bid)}. Please deliver the prize.`);
  } else {
    await channel?.send({ content: `Auction #${id} (**${done.item}**) ended with no bids.`, allowedMentions: { parse: [] } }).catch(() => {});
  }
}

function start(client) {
  for (const a of q.open.all()) schedule(client, a);
  setInterval(() => {
    for (const a of q.due.all(Date.now())) close(client, a.id).catch((err) => console.error(`Closing auction #${a.id} failed:`, err));
  }, SWEEP_MS);
}

module.exports = { create, cancel, handleButton, handleModal, start, get: (id) => q.get.get(id) };
