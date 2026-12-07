const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require("discord.js");
const config = require("../config");
const db = require("../db/db");
const economy = require("./economy");
const { respond } = require("./botChannel");
const { COLORS, embed } = require("./embeds");

const G = config.gambling;
const BLACKJACK_TIMEOUT_MS = 2 * 60 * 1000;

const q = {
  hold: db.prepare("INSERT INTO gamble_holds (user_id, game, bet, created_at) VALUES (?, ?, ?, ?)"),
  getHold: db.prepare("SELECT * FROM gamble_holds WHERE user_id = ?"),
  release: db.prepare("DELETE FROM gamble_holds WHERE user_id = ?"),
  allHolds: db.prepare("SELECT * FROM gamble_holds")
};

// ---------------------------------------------------------------------------
// Pure game logic (no Discord, no money) so the odds can be simulated.
// Each returns { multiplier, ... }: payout = bet * multiplier (0 = lost).
// ---------------------------------------------------------------------------

// 49% to win, pays 2x. Return to player 98%.
function playCoinflip(call, rand = Math.random) {
  const won = rand() < 0.49;
  const landed = won ? call : call === "heads" ? "tails" : "heads";
  return { multiplier: won ? 2 : 0, landed };
}

// Roll 1-100: 60-89 pays 2x, 90-98 pays 3x, 99-100 pays 5x. Return 97%.
function playDice(rand = Math.random) {
  const roll = Math.floor(rand() * 100) + 1;
  const multiplier = roll >= 99 ? 5 : roll >= 90 ? 3 : roll >= 60 ? 2 : 0;
  return { multiplier, roll };
}

// Three weighted reels. Any pair pays 1.5x; three of a kind pays the symbol's
// multiplier. Return about 95% (see scripts/simulate-gambling.js).
const SLOT_SYMBOLS = [
  { emoji: "🍒", weight: 30, triple: 2 },
  { emoji: "🍋", weight: 25, triple: 3 },
  { emoji: "🍇", weight: 20, triple: 6 },
  { emoji: "🔔", weight: 15, triple: 10 },
  { emoji: "💎", weight: 7, triple: 40 },
  { emoji: "7️⃣", weight: 3, triple: 250 }
];
const SLOT_PAIR = 1.5;
const SLOT_TOTAL = SLOT_SYMBOLS.reduce((n, s) => n + s.weight, 0);

function spinReel(rand) {
  let r = rand() * SLOT_TOTAL;
  for (const s of SLOT_SYMBOLS) if ((r -= s.weight) < 0) return s;
  return SLOT_SYMBOLS[0];
}

function playSlots(rand = Math.random) {
  const reels = [spinReel(rand), spinReel(rand), spinReel(rand)];
  const [a, b, c] = reels;
  let multiplier = 0;
  if (a === b && b === c) multiplier = a.triple;
  else if (a === b || b === c || a === c) multiplier = SLOT_PAIR;
  return { multiplier, reels: reels.map((s) => s.emoji) };
}

// Blackjack: infinite deck, dealer stands on all 17s, natural pays 3:2,
// no splits or doubles.
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const SUITS = ["♠", "♥", "♦", "♣"];

function drawCard(rand = Math.random) {
  return { rank: RANKS[Math.floor(rand() * 13)], suit: SUITS[Math.floor(rand() * 4)] };
}

function handValue(cards) {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    if (c.rank === "A") {
      aces++;
      total += 11;
    } else total += ["J", "Q", "K"].includes(c.rank) ? 10 : Number(c.rank);
  }
  while (total > 21 && aces--) total -= 10;
  return total;
}

const isNatural = (cards) => cards.length === 2 && handValue(cards) === 21;

function dealerPlay(dealer, rand = Math.random) {
  while (handValue(dealer) < 17) dealer.push(drawCard(rand));
}

// Settles a finished hand. Returns { multiplier, outcome }.
function settleBlackjack(player, dealer) {
  const p = handValue(player);
  const d = handValue(dealer);
  if (p > 21) return { multiplier: 0, outcome: "Bust" };
  if (isNatural(player) && !isNatural(dealer)) return { multiplier: 2.5, outcome: "Blackjack!" };
  if (isNatural(dealer) && !isNatural(player)) return { multiplier: 0, outcome: "Dealer blackjack" };
  if (d > 21) return { multiplier: 2, outcome: "Dealer busts" };
  if (p > d) return { multiplier: 2, outcome: "You win" };
  if (p === d) return { multiplier: 1, outcome: "Push" };
  return { multiplier: 0, outcome: "Dealer wins" };
}

// ---------------------------------------------------------------------------
// Discord side
// ---------------------------------------------------------------------------
const lastPlayed = new Map(); // userId -> timestamp
const games = new Map(); // userId -> blackjack game

// Common checks. Returns an error string, or null if they may play.
function checkCanPlay(interaction, bet) {
  if (!interaction.member?.roles.cache.has(config.roles.verified)) return "Only verified members can gamble.";
  if (bet < G.minBet || bet > G.maxBet) return `Bets must be between ${economy.format(G.minBet)} and ${economy.format(G.maxBet)}.`;
  const wait = (lastPlayed.get(interaction.user.id) || 0) + G.cooldownSec * 1000 - Date.now();
  if (wait > 0) return `Slow down. You can play again in ${Math.ceil(wait / 1000)}s.`;
  return null;
}

// Takes the bet. For blackjack the bet is also recorded as held until settled.
const takeBet = db.transaction((userId, game, bet, hold) => {
  if (hold && q.getHold.get(userId)) return "busy";
  if (!economy.spend(userId, bet, `Gamble: ${game}`)) return "short";
  if (hold) q.hold.run(userId, game, bet, Date.now());
  return "ok";
});

const payOut = db.transaction((userId, game, bet, multiplier, release) => {
  if (release) q.release.run(userId);
  const payout = Math.floor(bet * multiplier);
  if (payout > 0) economy.add(userId, payout, multiplier === 1 ? `Gamble push: ${game}` : `Gamble win: ${game}`);
  return payout;
});

function resultLine(bet, multiplier, payout) {
  if (multiplier === 0) return `You lost ${economy.format(bet)}.`;
  if (multiplier === 1) return `Your ${economy.format(bet)} bet was returned.`;
  return `You won ${economy.format(payout - bet)}! (${economy.format(payout)} back on ${economy.format(bet)})`;
}

async function start(interaction, game, bet, extra = {}) {
  const error = checkCanPlay(interaction, bet);
  if (error) return interaction.reply({ content: error, flags: MessageFlags.Ephemeral });

  const userId = interaction.user.id;
  const taken = takeBet(userId, game, bet, game === "blackjack");
  if (taken === "busy") return interaction.reply({ content: "Finish your current blackjack hand first.", flags: MessageFlags.Ephemeral });
  if (taken === "short") {
    return interaction.reply({ content: `You don't have enough. You have ${economy.format(economy.balance(userId))}.`, flags: MessageFlags.Ephemeral });
  }
  lastPlayed.set(userId, Date.now());

  if (game === "blackjack") return startBlackjack(interaction, bet);

  let result;
  let title;
  let body;
  if (game === "coinflip") {
    result = playCoinflip(extra.call);
    title = "🪙 Coinflip";
    body = `You called **${extra.call}**. It landed **${result.landed}**.`;
  } else if (game === "dice") {
    result = playDice();
    title = "🎲 Dice";
    body = `You rolled **${result.roll}**.\n-# 60+ pays 2× · 90+ pays 3× · 99+ pays 5×`;
  } else {
    result = playSlots();
    title = "🎰 Slots";
    body = `**[ ${result.reels.join(" ")} ]**`;
  }
  const payout = payOut(userId, game, bet, result.multiplier, false);
  const e = embed(result.multiplier > 1 ? COLORS.ok : result.multiplier === 1 ? COLORS.muted : COLORS.bad)
    .setTitle(title)
    .setDescription(`${body}\n\n${resultLine(bet, result.multiplier, payout)}\nBalance: ${economy.format(economy.balance(userId))}`);
  return respond(interaction, { embeds: [e] });
}

// --- Blackjack ---------------------------------------------------------------
const cardText = (cards) => cards.map((c) => `\`${c.rank}${c.suit}\``).join(" ");

function blackjackEmbed(g, done, result, payout) {
  const dealerShown = done ? `${cardText(g.dealer)} (**${handValue(g.dealer)}**)` : `${cardText([g.dealer[0]])} \`??\``;
  const lines = [`**Your hand:** ${cardText(g.player)} (**${handValue(g.player)}**)`, `**Dealer:** ${dealerShown}`];
  if (done) {
    lines.push("", `**${result.outcome}.** ${resultLine(g.bet, result.multiplier, payout)}`);
    lines.push(`Balance: ${economy.format(economy.balance(g.userId))}`);
  } else {
    lines.push("", `Bet: ${economy.format(g.bet)}`, "-# Blackjack pays 3:2 · dealer stands on 17");
  }
  const color = !done ? COLORS.brand : result.multiplier > 1 ? COLORS.ok : result.multiplier === 1 ? COLORS.muted : COLORS.bad;
  return embed(color).setTitle("🃏 Blackjack").setDescription(lines.join("\n"));
}

function blackjackRow(userId, disabled) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`gmb:hit:${userId}`).setLabel("Hit").setStyle(ButtonStyle.Primary).setDisabled(disabled),
    new ButtonBuilder().setCustomId(`gmb:stand:${userId}`).setLabel("Stand").setStyle(ButtonStyle.Secondary).setDisabled(disabled)
  );
}

function finishBlackjack(g) {
  clearTimeout(g.timer);
  games.delete(g.userId);
  if (handValue(g.player) <= 21 && !isNatural(g.player)) dealerPlay(g.dealer);
  const result = settleBlackjack(g.player, g.dealer);
  const payout = payOut(g.userId, "blackjack", g.bet, result.multiplier, true);
  return { embeds: [blackjackEmbed(g, true, result, payout)], components: [blackjackRow(g.userId, true)] };
}

async function startBlackjack(interaction, bet) {
  const g = {
    userId: interaction.user.id,
    bet,
    player: [drawCard(), drawCard()],
    dealer: [drawCard(), drawCard()],
    edit: null, // edits the hand's message, wherever it was posted
    timer: null
  };
  // A natural on either side ends the hand straight away.
  if (isNatural(g.player) || isNatural(g.dealer)) return respond(interaction, finishBlackjack(g));

  games.set(g.userId, g);
  g.timer = setTimeout(() => {
    if (games.get(g.userId) !== g) return;
    const final = finishBlackjack(g); // settle the bet even if the message is gone
    g.edit?.(final).catch(() => {});
  }, BLACKJACK_TIMEOUT_MS);
  g.edit = await respond(interaction, { embeds: [blackjackEmbed(g, false)], components: [blackjackRow(g.userId, false)] });
}

async function handleButton(interaction) {
  const [, action, ownerId] = interaction.customId.split(":");
  if (interaction.user.id !== ownerId) return interaction.reply({ content: "That's not your hand.", flags: MessageFlags.Ephemeral });
  const g = games.get(ownerId);
  if (!g) return interaction.reply({ content: "This hand is already over.", flags: MessageFlags.Ephemeral });

  if (action === "hit") {
    g.player.push(drawCard());
    if (handValue(g.player) >= 21) return interaction.update(finishBlackjack(g));
    return interaction.update({ embeds: [blackjackEmbed(g, false)], components: [blackjackRow(g.userId, false)] });
  }
  return interaction.update(finishBlackjack(g));
}

// Bets held by hands that a restart cut off are returned on startup.
const refundHeld = db.transaction(() => {
  const rows = q.allHolds.all();
  for (const h of rows) {
    economy.add(h.user_id, h.bet, `Refund: ${h.game} interrupted by restart`);
    q.release.run(h.user_id);
  }
  if (rows.length) console.log(`Gambling: refunded ${rows.length} unfinished hand(s).`);
});

module.exports = {
  start,
  handleButton,
  refundHeld,
  // exported for scripts/simulate-gambling.js
  playCoinflip,
  playDice,
  playSlots,
  drawCard,
  handValue,
  isNatural,
  dealerPlay,
  settleBlackjack
};
