// Builds the static GitHub Pages site into _site/ from site/ plus the bot's
// config.json, so the handbook's prices, rates and limits always match what the
// bot is running. No dependencies: `node scripts/build-site.js`.
//
// Only public-safe numbers from config.json are read here (economy, leveling,
// gambling, auctions, custom roles, check-ins, bumps, verification timings,
// role menu titles). Never pull in channel/role IDs or anything from .env.

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const SITE = path.join(ROOT, "site");
const OUT = path.join(ROOT, "_site");

const config = JSON.parse(fs.readFileSync(path.join(ROOT, "config.json"), "utf8"));
const siteCfg = JSON.parse(fs.readFileSync(path.join(SITE, "site.json"), "utf8"));

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const num = (n) => Number(n ?? 0).toLocaleString("en-US");

const E = config.economy ?? {};
const L = config.leveling ?? {};
const G = config.gambling ?? {};
const A = config.auctions ?? {};
const C = config.customRoles ?? {};
const K = config.checkIns ?? {};
const B = config.bump ?? {};
const V = config.verification ?? {};
const REQ = L.requirements ?? {};
const CUR = E.currencyName ?? "Tributes";

// XP needed to reach a level: same curve as src/lib/leveling.js.
const xpForLevel = (n) => Math.round(L.curveBase * Math.pow(L.curveGrowth, n - 1));
const totalXp = (lvl) => Array.from({ length: lvl }, (_, i) => xpForLevel(i + 1)).reduce((a, b) => a + b, 0);

const gatesRows = [
  ["camera", "Camera on in voice"],
  ["events", "Getting paid for events"],
  ["auctions", "Bidding in auctions"]
]
  .filter(([k]) => REQ[k] > 0)
  .sort((a, b) => REQ[a[0]] - REQ[b[0]])
  .map(([k, label]) => `<tr><td>${esc(label)}</td><td>Level ${REQ[k]}</td><td>${num(totalXp(REQ[k]))} XP</td></tr>`)
  .join("");

const levelRows = [1, 5, 10, 15, 20, 25]
  .map((l) => `<tr><td>${l}</td><td>${num(totalXp(l))}</td><td>${num(L.tributesPerLevel * l)} ${esc(CUR)}</td></tr>`)
  .join("");

const menus = Object.values(config.roleMenus ?? {})
  .map((m) => m.title)
  .filter((t) => t && !/:/.test(t))
  .map((t) => `<li>${esc(t)}</li>`)
  .join("");

const VARS = {
  JOIN_BUTTON: siteCfg.joinUrl ? `<a class="btn primary" href="${esc(siteCfg.joinUrl)}" rel="noopener">Join the server</a>` : "",
  JOIN_TOP: siteCfg.joinUrl ? `<a class="join" href="${esc(siteCfg.joinUrl)}" rel="noopener">Join</a>` : "",
  CUR: esc(CUR),
  START_BAL: num(E.startingBalance),
  MSG_XP: `${L.messageXp?.[0]}–${L.messageXp?.[1]}`,
  MSG_CD: num(L.messageCooldownSec),
  VOICE_XP: num(L.voiceXpPerMin),
  INTRO_XP: num(L.introBonusXp),
  GRACE_DAYS: num(L.graceDays),
  DECAY: num(L.decayPercentPerDay),
  PER_LEVEL: num(L.tributesPerLevel),
  GATES_ROWS: gatesRows,
  LEVEL_ROWS: levelRows,
  MIN_BET: num(G.minBet),
  MAX_BET: num(G.maxBet),
  BET_CD: num(G.cooldownSec),
  MIN_BID: num(A.minStartingBid),
  INCREMENT: num(A.defaultIncrement),
  ANTI_SNIPE: num(A.antiSnipeSeconds),
  AUCTION_LVL: num(REQ.auctions),
  ROLE_PRICE: num(C.price),
  ROLE_EDIT: num(C.editPrice),
  CHECKIN_HOURS: num(K.intervalHours),
  CHECKIN_PAY: num(K.rewardTributes),
  BUMP_PAY: num(B.rewardTributes),
  BUMP_HOURS: num((B.intervalMinutes ?? 120) / 60),
  IDLE_HOURS: num(V.idleCloseHours),
  MENUS: menus
};

const NAV = [
  ["index.html", "Home"],
  ["handbook.html", "Handbook"]
];

function layout(rel, meta, body) {
  const nav = NAV.map(([href, label]) => `<a href="${href}"${href === rel ? ' aria-current="page"' : ""}>${label}</a>`).join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(meta.title)}</title>
<meta name="description" content="${esc(meta.description)}">
<meta name="rating" content="adult">
<meta property="og:title" content="${esc(meta.title)}">
<meta property="og:description" content="${esc(meta.description)}">
<meta property="og:image" content="https://remnantactual.github.io/madam-midnight/assets/share.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="assets/icon.png">
<link rel="stylesheet" href="assets/style.css">
</head>
<body>
<header class="topbar"><div class="topbar-inner">
  <a class="brand" href="index.html" aria-label="Midnight Temptations"><img src="assets/icon.png" alt="" width="32" height="32"><span>Midnight Temptations</span></a>
  <nav>${nav}</nav>
  ${VARS.JOIN_TOP}
</div></header>
<main class="wrap">
${body}
</main>
<footer class="foot"><div class="wrap">Midnight Temptations is a 21+ Discord community. Madam Midnight is its bot. Not affiliated with Discord or DISBOARD.</div></footer>
</body>
</html>
`;
}

function write(rel, content) {
  const p = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

fs.rmSync(OUT, { recursive: true, force: true });

const pagesDir = path.join(SITE, "pages");
const pages = fs.readdirSync(pagesDir).filter((f) => f.endsWith(".html"));
for (const rel of pages) {
  let src = fs.readFileSync(path.join(pagesDir, rel), "utf8");
  const meta = {
    title: src.match(/<!--\s*title:\s*(.*?)\s*-->/)?.[1] ?? "",
    description: src.match(/<!--\s*description:\s*(.*?)\s*-->/)?.[1] ?? ""
  };
  src = src.replace(/<!--\s*(title|description):.*?-->\n?/g, "");
  src = src.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => {
    if (!(k in VARS)) throw new Error(`${rel}: unknown placeholder ${m}`);
    return String(VARS[k]);
  });
  write(rel, layout(rel, meta, src));
}

for (const f of fs.readdirSync(path.join(SITE, "assets"))) {
  write("assets/" + f, fs.readFileSync(path.join(SITE, "assets", f)));
}

write(".nojekyll", "");
console.log(`Built _site/: ${pages.length} pages.`);
