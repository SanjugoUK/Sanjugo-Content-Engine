// Sanjugo Club rules (Letter 1, approved 7 Dec 2026), as plain functions with no database, so they can be tested.
// Money is in pence; 1 Koban = 1p, so Koban and pence are the same number.
// Every number comes from Settings (Creator Studio → Sanjugo Club → Settings), with these defaults.

export const DEFAULT_RULES = {
  unit: "Koban",
  open: true,                // sign-ups and staff actions allowed
  welcome: 500,              // Koban on joining
  welcomeCap: 5,             // £ most a welcome redemption can take off
  welcomeSameVisit: false,   // false = welcome Koban usable from the next visit (not on the joining day)
  rate: 1,                   // Koban per £1 (Member)
  goldRate: 2,               // Koban per £1 (Gold)
  minBill: 35,               // £ food and drink needed to use Koban
  step: 1,                   // £ steps for Koban use
  earnedCap: 10,             // £ most earned Koban can take off per visit
  goldSpend: 3000,           // £ eligible spend in a rolling 12 months to reach Gold
  goldMonths: 12,            // how long Gold lasts
  goldUses: 2,               // 10% off uses per Gold year
  goldPercent: 10,           // % off for Gold
  goldNeedsBooking: true,    // Gold 10% only on visits booked in advance (Letter 1); staff tick it, or OpenTable does
  flagOver: 500,             // £ bills over this are accepted but flagged
  undoMinutes: 15,
  expiryMonths: 12,          // Koban expire this long after the last earn (nightly job: next phase)
  branches: [
    { name: "Shoreditch", letter: "S" },
    { name: "Angel", letter: "A" },
    { name: "Victoria", letter: "V" },
  ],
  termsVersion: "draft-2026-12",
  terms: "",
  privacy: "",
  marketingText: "Optional: send me Sanjugo Club offers, news and prize draw updates by email and WhatsApp. I can switch these off any time.",
  bonuses: [],               // bonus Koban for campaigns (Valentine's double Koban…) — see bonusesToday below
  loginOnScreen: false,      // DEMO ONLY: a mobile or email that's on a card signs straight in, no code (no text/email sender yet). Off = 6-number code, read out from Creator Studio → Sanjugo Club → Log
  redeemMinutes: 30,         // how long a guest's redeem code (My Card → Redeem) stays valid
};

const num = (v, d, lo, hi) => {
  const n = v === "" || v == null || isNaN(+v) ? d : +v;
  return Math.min(hi, Math.max(lo, n));
};

// Settings saved by managers, checked and filled in with the defaults.
// The club was renamed from "Club 35" to "Sanjugo Club" (17 Dec 2026): wording saved under the old name reads with the new one.
const newName = (t) => String(t || "").replace(/Sanjugo · Club 35|Sanjugo Club 35|Club 35/g, "Sanjugo Club");

export function normRules(saved) {
  const s = Object.assign({}, DEFAULT_RULES, saved || {});
  const D = DEFAULT_RULES;
  const branches = Array.isArray(s.branches) ? s.branches.filter((b) => b && b.name && /^[A-Z]$/.test(b.letter || "")) : [];
  return {
    unit: String(s.unit || D.unit).trim().slice(0, 20) || D.unit,
    open: s.open !== false,
    welcome: Math.round(num(s.welcome, D.welcome, 0, 5000)),
    welcomeCap: num(s.welcomeCap, D.welcomeCap, 0, 100),
    welcomeSameVisit: !!s.welcomeSameVisit,
    rate: num(s.rate, D.rate, 0, 20),
    goldRate: num(s.goldRate, D.goldRate, 0, 20),
    minBill: num(s.minBill, D.minBill, 0, 1000),
    step: num(s.step, D.step, 0.01, 100),
    earnedCap: num(s.earnedCap, D.earnedCap, 0, 500),
    goldSpend: num(s.goldSpend, D.goldSpend, 1, 1e6),
    goldMonths: Math.round(num(s.goldMonths, D.goldMonths, 1, 60)),
    goldUses: Math.round(num(s.goldUses, D.goldUses, 0, 50)),
    goldPercent: num(s.goldPercent, D.goldPercent, 0, 100),
    goldNeedsBooking: s.goldNeedsBooking !== false,
    flagOver: num(s.flagOver, D.flagOver, 1, 1e6),
    undoMinutes: Math.round(num(s.undoMinutes, D.undoMinutes, 0, 1440)),
    expiryMonths: Math.round(num(s.expiryMonths, D.expiryMonths, 1, 120)),
    branches: branches.length ? branches.map((b) => ({ name: String(b.name).slice(0, 40), letter: b.letter })) : D.branches,
    termsVersion: String(s.termsVersion || D.termsVersion).slice(0, 40),
    terms: newName(s.terms),
    privacy: newName(s.privacy),
    marketingText: newName(s.marketingText || D.marketingText).slice(0, 400),
    bonuses: normBonuses(s.bonuses, branches.length ? branches.map((b) => b.name) : D.branches.map((b) => b.name)),
    loginOnScreen: !!s.loginOnScreen,
    redeemMinutes: Math.round(num(s.redeemMinutes, D.redeemMinutes, 5, 240)),
  };
}

/* ---------- Bonus Koban for campaigns ----------
   Managers add these in Creator Studio → Sanjugo Club → Settings, e.g. "Valentine's Day: double Koban on 14 Feb".
   A bonus runs on London days from…to (both included), and can be limited to some days of the week, some branches,
   Gold or Members only, and bills of £X or more. Kinds:
     multiply — the visit earns value × the usual Koban (2 = double; Gold's 2 per £1 becomes 4)
     extra    — value Koban on top, once per visit
   Only one bonus per visit: if two run on the same day, the guest gets the bigger one. "cap" = most bonus Koban per visit (0 = no limit). */
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export function normBonuses(list, branchNames) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const b of list.slice(0, 60)) {
    if (!b || !/^[\w-]{1,40}$/.test(String(b.id || ""))) continue;
    const name = String(b.name || "").trim().slice(0, 60);
    const from = String(b.from || ""), to = String(b.to || b.from || "");
    if (!name || !DAY_RE.test(from) || !DAY_RE.test(to) || to < from) continue;
    const kind = b.kind === "extra" ? "extra" : "multiply";
    const value = kind === "extra" ? Math.round(num(b.value, 100, 1, 10000)) : Math.round(num(b.value, 2, 1.1, 10) * 10) / 10;
    const days = Array.isArray(b.days) ? [...new Set(b.days.map((d) => +d).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
    const branches = Array.isArray(b.branches) ? branchNames.filter((n) => b.branches.includes(n)) : [];
    out.push({
      id: String(b.id), name, from, to, kind, value,
      days: days.length === 7 ? [] : days,                       // [] = every day
      branches: branches.length === branchNames.length ? [] : branches, // [] = every branch
      who: ["member", "gold"].includes(b.who) ? b.who : "all",
      minBill: num(b.minBill, 0, 0, 10000),                       // £ food and drink; 0 = any bill
      cap: Math.round(num(b.cap, 0, 0, 100000)),                  // most bonus Koban per visit; 0 = no limit
      show: b.show !== false,                                     // show it on guests' cards
      withKoban: !!b.withKoban,                                   // also on bills where Koban come off (Letter 1 "no stacking": off unless management agrees)
      on: b.on !== false,
    });
  }
  return out;
}

// "Double Koban", "Triple Koban", "1.5× Koban", "+200 Koban"
export function bonusLabel(b, unit = "Koban") {
  if (b.kind === "extra") return "+" + b.value.toLocaleString("en-GB") + " " + unit;
  return b.value === 2 ? "Double " + unit : b.value === 3 ? "Triple " + unit : b.value + "× " + unit;
}

// The bonuses that could apply to a visit today at this branch for this member (before looking at the bill).
export function bonusesToday(rules, { branch, gold, now } = {}) {
  const day = londonDay(now || Date.now());
  const dow = new Date(day + "T12:00:00Z").getUTCDay(); // 0 = Sunday
  return (rules.bonuses || []).filter((b) => b.on && day >= b.from && day <= b.to
    && (!b.days.length || b.days.includes(dow))
    && (!b.branches.length || !branch || b.branches.includes(branch))
    && (b.who === "all" || (b.who === "gold") === !!gold));
}

// The one bonus this bill gets (the biggest), and how many Koban it adds. earned = what the visit earns without a bonus.
// take = what comes off the bill: Letter 1 says Koban can't be used on the same bill as another promotion,
// so a bonus skips bills where Koban come off unless that bonus says otherwise (withKoban).
export function bestBonus(list, { subtotal, earned, take }) {
  let best = null;
  for (const b of list || []) {
    if (subtotal < Math.round(b.minBill * 100)) continue;
    if (take === "koban" && !b.withKoban) continue;
    let extra = b.kind === "extra" ? b.value : Math.floor(earned * (b.value - 1) + 1e-9);
    if (b.cap > 0) extra = Math.min(extra, b.cap);
    if (extra > 0 && (!best || extra > best.extra)) best = { bonus: b, extra };
  }
  return best;
}

const P = (pounds) => Math.round(pounds * 100); // £ → pence

// The calendar day in London (YYYY-MM-DD).
export function londonDay(d) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(d ? new Date(d) : new Date());
}

export function addMonths(iso, months) {
  const d = new Date(iso);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString();
}

// Is this member Gold right now? (Gold that has run out counts as Member until the re-check.)
export function isGold(m, now) {
  return m.tier === "gold" && !!m.gold_until && new Date(m.gold_until) > new Date(now || Date.now());
}

// Welcome Koban can be used from the next visit (unless the welcomeSameVisit switch is on).
export function welcomeUnlocked(m, rules, now) {
  if (!(m.welcome_left > 0)) return false;
  if (rules.welcomeSameVisit) return true;
  return londonDay(now || Date.now()) > londonDay(m.joined_at);
}

// What a member could use on a qualifying bill (£35+), before looking at the bill itself.
export function limits(m, rules, now) {
  const gold = isGold(m, now);
  const earned = Math.max(0, (m.points || 0) - (m.welcome_left || 0));
  const stepP = P(rules.step);
  const floorStep = (p) => Math.floor(p / stepP + 1e-9) * stepP;
  const welcomeAvail = welcomeUnlocked(m, rules, now) ? floorStep(Math.min(m.welcome_left, P(rules.welcomeCap))) : 0;
  const earnedAvail = floorStep(Math.min(earned, P(rules.earnedCap)));
  return {
    gold,
    rate: gold ? rules.goldRate : rules.rate,
    earned,
    welcomeLeft: m.welcome_left || 0,
    welcomeLocked: (m.welcome_left || 0) > 0 && !welcomeUnlocked(m, rules, now),
    welcomeAvail,
    earnedAvail,
    maxOff: Math.max(welcomeAvail, earnedAvail), // pence; one redemption per visit, from one pot
    goldUsesLeft: gold ? Math.max(0, m.gold_uses_left || 0) : 0,
    minBill: P(rules.minBill),
    stepP,
  };
}

const fail = (code, error) => ({ ok: false, code, error });

// Work out one bill: what comes off, what it earns, whether it's flagged.
// take: "none" | "koban" | "gold10". amount: pence of Koban to take off (koban only). booked: Gold 10% was booked in advance.
export function quoteVisit(m, rules, { subtotal, take = "none", amount = 0, booked = false, now, branch } = {}) {
  const sub = Math.round(+subtotal || 0);
  if (!(sub > 0)) return fail("bill", "Type the food and drink total (no service charge).");
  if (sub > 1000000) return fail("bill", "That bill looks too big — check the amount.");
  const L = limits(m, rules, now);
  let discount = 0, kobanUsed = 0, welcomeUsed = 0, goldUse = 0, source = "";

  if (take === "koban") {
    const a = Math.round(+amount || 0);
    if (sub < L.minBill) return fail("min_bill", `${rules.unit} can be used on bills of £${rules.minBill} or more of food and drink.`);
    if (!(a > 0)) return fail("amount", "Pick how much to take off.");
    if (a % L.stepP) return fail("amount", `${rules.unit} come off in £${rules.step} steps.`);
    if (a > sub) return fail("amount", "That's more than the bill.");
    if (a <= L.welcomeAvail) { source = "welcome"; welcomeUsed = a; }
    else if (a <= L.earnedAvail) source = "earned";
    else if (L.welcomeLocked && a <= Math.min(L.welcomeLeft, P(rules.welcomeCap)) && L.earnedAvail < a)
      return fail("welcome_locked", `The welcome ${rules.unit} can be used from their next visit.`);
    else return fail("amount", `They can take off up to £${(L.maxOff / 100).toFixed(2)} today.`);
    discount = a; kobanUsed = a;
  } else if (take === "gold10") {
    if (!L.gold) return fail("not_gold", "Gold 10% is for Gold members only.");
    if (!(L.goldUsesLeft > 0)) return fail("no_gold_uses", "No Gold 10% uses left this Gold year.");
    if (rules.goldNeedsBooking && !booked) return fail("not_booked", "Gold 10% needs to be booked in advance — tick to confirm it was.");
    discount = Math.floor((sub * rules.goldPercent) / 100);
    goldUse = 1;
  } else if (take !== "none") {
    return fail("take", "Unknown option.");
  }

  const earnBase = sub - discount;
  const basePoints = Math.floor(((earnBase / 100) * L.rate) + 1e-9);
  const B = bestBonus(bonusesToday(rules, { branch, gold: L.gold, now }), { subtotal: sub, earned: basePoints, take });
  const bonusPoints = B ? B.extra : 0;
  return {
    ok: true, subtotal: sub, take, discount, kobanUsed, welcomeUsed, source, goldUse,
    earnBase, rate: L.rate, basePoints, bonusPoints, bonusId: B ? B.bonus.id : null, bonusName: B ? B.bonus.name : "",
    pointsEarned: basePoints + bonusPoints,
    flagged: sub > P(rules.flagOver),
    toPay: sub - discount,
  };
}

// A guest asking for a redeem code on My Card (before the bill is known): the same limits staff see.
// The bill itself (£35+) is checked when staff record it.
export function redeemCheck(m, rules, amount, now) {
  const L = limits(m, rules, now);
  if (!(L.maxOff > 0)) {
    if (L.welcomeLocked) return fail("welcome_locked", `Your welcome ${rules.unit} can be used from your next visit.`);
    return fail("too_few", `You can redeem once you have ${L.stepP} ${rules.unit} (£${rules.step}).`);
  }
  const a = Math.round(+amount || 0);
  if (!(a > 0)) return fail("amount", "Pick how much to take off.");
  if (a % L.stepP) return fail("amount", `${rules.unit} come off in £${rules.step} steps.`);
  if (a > L.maxOff) return fail("amount", `You can redeem up to £${(L.maxOff / 100).toFixed(2)} on one bill.`);
  return { ok: true, amount: a, source: a <= L.welcomeAvail ? "welcome" : "earned" };
}

// Gold status after a visit or on a re-check. spend12: eligible spend (pence) in the last 12 months.
export function goldCheck(m, spend12, rules, now) {
  const at = new Date(now || Date.now()).toISOString();
  const reached = spend12 >= P(rules.goldSpend);
  const fresh = { tier: "gold", gold_from: at, gold_until: addMonths(at, rules.goldMonths), gold_uses_left: rules.goldUses };
  if (m.tier === "gold" && m.gold_until && new Date(m.gold_until) > new Date(at)) return { changed: false };
  if (m.tier === "gold") return reached ? Object.assign({ changed: true, renewed: true }, fresh)
    : { changed: true, downgraded: true, tier: "member", gold_from: null, gold_until: null, gold_uses_left: 0 };
  return reached ? Object.assign({ changed: true, upgraded: true }, fresh) : { changed: false };
}

// "A 4821"
export const codeShow = (c) => (c ? c.slice(0, 1) + " " + c.slice(1) : "");

// UK numbers become 44…; numbers typed with + or 00 keep their country code.
export function normMobile(s) {
  const raw = String(s || "").trim();
  const intl = raw.startsWith("+") || raw.startsWith("00");
  let d = raw.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  else if (!intl && d.startsWith("0")) d = "44" + d.slice(1);
  else if (!intl && d.length === 10 && d.startsWith("7")) d = "44" + d;
  return /^\d{10,15}$/.test(d) ? d : "";
}
export const showMobile = (p) => (!p ? "" : p.startsWith("44") && p.length === 12 ? "0" + p.slice(2, 6) + " " + p.slice(6) : p.startsWith("44") ? "0" + p.slice(2) : "+" + p);

export function normEmail(s) {
  const e = String(s || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 120 ? e : "";
}

// "14/03", "14 3", "14.03" → {day, month}
export function parseBirthday(s) {
  const m = String(s || "").match(/^\s*(\d{1,2})\s*[\/.\- ]\s*(\d{1,2})\s*$/);
  if (!m) return null;
  const day = +m[1], month = +m[2];
  const max = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return month >= 1 && month <= 12 && day >= 1 && day <= max ? { day, month } : null;
}

// Pounds typed by staff ("45.60", "£45.6") → pence, or NaN.
export function pence(v) {
  const s = String(v == null ? "" : v).replace(/[£,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.round(parseFloat(s) * 100);
}
