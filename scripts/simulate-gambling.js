// Plays each game many times and prints the return to player (RTP).
// Below 100% means the house slowly takes Tributes out of circulation.
//
//   node scripts/simulate-gambling.js [plays]
const g = require("../src/lib/gambling");

const N = Number(process.argv[2] || 1_000_000);

function rtp(play) {
  let back = 0;
  for (let i = 0; i < N; i++) back += play();
  return ((back / N) * 100).toFixed(2) + "%";
}

// Simple player: hits below 17, or below 12 against a weak dealer card.
function blackjackRound() {
  const player = [g.drawCard(), g.drawCard()];
  const dealer = [g.drawCard(), g.drawCard()];
  if (!g.isNatural(player) && !g.isNatural(dealer)) {
    const up = g.handValue([dealer[0]]);
    const target = up >= 2 && up <= 6 ? 12 : 17;
    while (g.handValue(player) < target) player.push(g.drawCard());
    if (g.handValue(player) <= 21) g.dealerPlay(dealer);
  }
  return g.settleBlackjack(player, dealer).multiplier;
}

console.log(`${N.toLocaleString("en-US")} plays each:`);
console.log("coinflip ", rtp(() => g.playCoinflip("heads").multiplier));
console.log("dice     ", rtp(() => g.playDice().multiplier));
console.log("slots    ", rtp(() => g.playSlots().multiplier));
console.log("blackjack", rtp(blackjackRound));
