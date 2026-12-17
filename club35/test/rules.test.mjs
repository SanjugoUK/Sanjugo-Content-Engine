// The worked examples from Letter 1 §4 and the Letter 2 Phase 4 test cases.  Run: node --test club35/test
import test from "node:test";
import assert from "node:assert/strict";
import { normRules, quoteVisit, limits, goldCheck, welcomeUnlocked, normMobile, parseBirthday, pence, redeemCheck } from "../src/rules.js";
import { parseLookup, deviceLabel } from "../src/db.js";

const R = normRules({});
const JOINED_EARLIER = "2026-12-01T12:00:00.000Z";
const NOW = "2026-12-16T19:30:00.000Z";
const member = (o) => Object.assign({ tier: "member", points: 0, welcome_left: 0, joined_at: JOINED_EARLIER, gold_until: null, gold_uses_left: 0 }, o);
const gold = (o) => member(Object.assign({ tier: "gold", gold_from: "2026-10-01T00:00:00.000Z", gold_until: "2027-10-01T00:00:00.000Z", gold_uses_left: 2 }, o));

test("£100 food and drink (+ £12.50 service not typed in) earns 100 Koban", () => {
  const q = quoteVisit(member({ points: 0 }), R, { subtotal: 10000, now: NOW });
  assert.equal(q.ok, true);
  assert.equal(q.pointsEarned, 100);
});

test("part-pounds round down: £45.60 earns 45", () => {
  assert.equal(quoteVisit(member(), R, { subtotal: 4560, now: NOW }).pointsEarned, 45);
});

test("£40 bill on the joining day: welcome waits for the next visit, earns 40", () => {
  const m = member({ points: 500, welcome_left: 500, joined_at: "2026-12-16T19:00:00.000Z" });
  assert.equal(welcomeUnlocked(m, R, NOW), false);
  const q = quoteVisit(m, R, { subtotal: 4000, take: "koban", amount: 500, now: NOW });
  assert.equal(q.ok, false);
  assert.equal(q.code, "welcome_locked");
  assert.equal(quoteVisit(m, R, { subtotal: 4000, now: NOW }).pointsEarned, 40);
});

test("£40 joining bill with the 'same visit' switch on (Letter 1 wording): £5 off, earns 35", () => {
  const R2 = normRules({ welcomeSameVisit: true });
  const m = member({ points: 500, welcome_left: 500, joined_at: "2026-12-16T19:00:00.000Z" });
  const q = quoteVisit(m, R2, { subtotal: 4000, take: "koban", amount: 500, now: NOW });
  assert.equal(q.ok, true);
  assert.equal(q.discount, 500);
  assert.equal(q.source, "welcome");
  assert.equal(q.welcomeUsed, 500);
  assert.equal(q.pointsEarned, 35);
});

test("welcome on a later visit: up to £5, never more", () => {
  const m = member({ points: 500, welcome_left: 500 });
  assert.equal(limits(m, R, NOW).maxOff, 500);
  assert.equal(quoteVisit(m, R, { subtotal: 6000, take: "koban", amount: 500, now: NOW }).ok, true);
  assert.equal(quoteVisit(m, R, { subtotal: 6000, take: "koban", amount: 600, now: NOW }).ok, false);
});

test("£30 bill: using Koban is blocked, still earns 30", () => {
  const m = member({ points: 2000 });
  const q = quoteVisit(m, R, { subtotal: 3000, take: "koban", amount: 100, now: NOW });
  assert.equal(q.ok, false);
  assert.equal(q.code, "min_bill");
  assert.equal(quoteVisit(m, R, { subtotal: 3000, now: NOW }).pointsEarned, 30);
});

test("2,350 Koban on an £80 bill: up to 1,000 (£10) off, then earns 70", () => {
  const m = member({ points: 2350 });
  assert.equal(limits(m, R, NOW).maxOff, 1000);
  const q = quoteVisit(m, R, { subtotal: 8000, take: "koban", amount: 1000, now: NOW });
  assert.equal(q.ok, true);
  assert.equal(q.source, "earned");
  assert.equal(q.pointsEarned, 70);
  assert.equal(quoteVisit(m, R, { subtotal: 8000, take: "koban", amount: 1100, now: NOW }).ok, false);
});

test("Koban come off in £1 steps only", () => {
  assert.equal(quoteVisit(member({ points: 2000 }), R, { subtotal: 8000, take: "koban", amount: 250, now: NOW }).ok, false);
});

test("welcome and earned Koban never combine on one bill", () => {
  const m = member({ points: 800, welcome_left: 500 }); // 500 welcome + 300 earned
  const L = limits(m, R, NOW);
  assert.equal(L.welcomeAvail, 500);
  assert.equal(L.earnedAvail, 300);
  assert.equal(quoteVisit(m, R, { subtotal: 8000, take: "koban", amount: 800, now: NOW }).ok, false);
});

test("Gold 10% on £200: £20 off, earns 360 (2 per £1), uses one of the two", () => {
  const q = quoteVisit(gold({ points: 3000 }), R, { subtotal: 20000, take: "gold10", booked: true, now: NOW });
  assert.equal(q.ok, true);
  assert.equal(q.discount, 2000);
  assert.equal(q.pointsEarned, 360);
  assert.equal(q.goldUse, 1);
  assert.equal(q.kobanUsed, 0);
});

test("Gold 10% needs: Gold, uses left, and booked in advance", () => {
  assert.equal(quoteVisit(member(), R, { subtotal: 20000, take: "gold10", booked: true, now: NOW }).code, "not_gold");
  assert.equal(quoteVisit(gold({ gold_uses_left: 0 }), R, { subtotal: 20000, take: "gold10", booked: true, now: NOW }).code, "no_gold_uses");
  assert.equal(quoteVisit(gold(), R, { subtotal: 20000, take: "gold10", booked: false, now: NOW }).code, "not_booked");
  // Managers can switch the booking rule off in Settings; then Gold 10% works on any visit.
  assert.equal(quoteVisit(gold(), { ...R, goldNeedsBooking: false }, { subtotal: 20000, take: "gold10", booked: false, now: NOW }).discount, 2000);
});

test("Gold that has run out earns at the Member rate", () => {
  const m = gold({ gold_until: "2026-12-01T00:00:00.000Z" });
  assert.equal(quoteVisit(m, R, { subtotal: 10000, now: NOW }).pointsEarned, 100);
});

test("£620 bill: accepted and flagged", () => {
  const q = quoteVisit(member(), R, { subtotal: 62000, now: NOW });
  assert.equal(q.ok, true);
  assert.equal(q.flagged, true);
  assert.equal(q.pointsEarned, 620);
  assert.equal(quoteVisit(member(), R, { subtotal: 50000, now: NOW }).flagged, false);
});

test("Gold at £3,000 eligible spend in 12 months: 12 months, 2 uses", () => {
  assert.equal(goldCheck(member(), 299999, R, NOW).changed, false);
  const g = goldCheck(member(), 300000, R, NOW);
  assert.equal(g.upgraded, true);
  assert.equal(g.tier, "gold");
  assert.equal(g.gold_uses_left, 2);
  assert.equal(g.gold_until.slice(0, 10), "2027-12-16");
});

test("Gold year ends: stays Gold if still £3,000+, otherwise back to Member", () => {
  const ended = gold({ gold_until: "2026-12-01T00:00:00.000Z", gold_uses_left: 0 });
  const keep = goldCheck(ended, 310000, R, NOW);
  assert.equal(keep.renewed, true);
  assert.equal(keep.gold_uses_left, 2);
  const drop = goldCheck(ended, 100000, R, NOW);
  assert.equal(drop.downgraded, true);
  assert.equal(drop.tier, "member");
});

test("mobile, birthday and money typed by people", () => {
  assert.equal(normMobile("07700 900123"), "447700900123");
  assert.equal(normMobile("+44 7700 900123"), "447700900123");
  assert.equal(normMobile("123"), "");
  assert.deepEqual(parseBirthday("14/03"), { day: 14, month: 3 });
  assert.equal(parseBirthday("31/02"), null);
  assert.equal(pence("£45.60"), 4560);
  assert.ok(Number.isNaN(pence("12.345")));
});

/* ---------- Bonus Koban for campaigns (Settings → Bonus Koban) ---------- */
const VAL = "2027-02-14T19:30:00.000Z"; // Sunday 14 Feb 2027, evening in London
const withBonuses = (...bonuses) => normRules({ bonuses });
const valentines = { id: "b_val", name: "Valentine's Day", from: "2027-02-14", to: "2027-02-14", kind: "multiply", value: 2 };

test("Valentine's double Koban: £60 earns 120 on the day, 60 the day after", () => {
  const R2 = withBonuses(valentines);
  const q = quoteVisit(member(), R2, { subtotal: 6000, now: VAL, branch: "Angel" });
  assert.equal(q.basePoints, 60);
  assert.equal(q.bonusPoints, 60);
  assert.equal(q.pointsEarned, 120);
  assert.equal(q.bonusName, "Valentine's Day");
  assert.equal(quoteVisit(member(), R2, { subtotal: 6000, now: "2027-02-15T12:00:00.000Z" }).pointsEarned, 60);
});

test("Double Koban doubles Gold's 2 per £1 too, and only counts the part paid (after Gold 10%)", () => {
  const R2 = withBonuses(valentines);
  const q = quoteVisit(gold(), R2, { subtotal: 20000, take: "gold10", booked: true, now: VAL });
  assert.equal(q.discount, 2000);
  assert.equal(q.basePoints, 360);
  assert.equal(q.pointsEarned, 720);
});

test("Bonus limits: branch, Gold only, smallest bill, most per visit, days of the week", () => {
  const b = { ...valentines, branches: ["Angel"], who: "gold", minBill: 50, cap: 150 };
  const R2 = withBonuses(b);
  assert.equal(quoteVisit(gold(), R2, { subtotal: 20000, now: VAL, branch: "Victoria" }).bonusPoints, 0, "other branch");
  assert.equal(quoteVisit(member(), R2, { subtotal: 20000, now: VAL, branch: "Angel" }).bonusPoints, 0, "members not Gold");
  assert.equal(quoteVisit(gold(), R2, { subtotal: 4000, now: VAL, branch: "Angel" }).bonusPoints, 0, "under £50");
  assert.equal(quoteVisit(gold(), R2, { subtotal: 20000, now: VAL, branch: "Angel" }).bonusPoints, 150, "capped at 150");
  // Weekends of February only (Sat 6, Sun 0): Monday 15 Feb gets nothing.
  const R3 = withBonuses({ ...valentines, id: "b_wk", from: "2027-02-01", to: "2027-02-28", days: [0, 6] });
  assert.equal(quoteVisit(member(), R3, { subtotal: 6000, now: VAL }).bonusPoints, 60);
  assert.equal(quoteVisit(member(), R3, { subtotal: 6000, now: "2027-02-15T12:00:00.000Z" }).bonusPoints, 0);
});

test("Extra Koban per visit; two bonuses on one day → the bigger one only; switched-off bonus does nothing", () => {
  const extra = { id: "b_x", name: "Launch week", from: "2027-02-10", to: "2027-02-20", kind: "extra", value: 200 };
  const R2 = withBonuses(valentines, extra);
  assert.equal(quoteVisit(member(), R2, { subtotal: 6000, now: VAL }).bonusPoints, 200, "+200 beats +60");
  assert.equal(quoteVisit(member(), R2, { subtotal: 30000, now: VAL }).bonusPoints, 300, "double (300) beats +200");
  assert.equal(quoteVisit(member(), withBonuses({ ...valentines, on: false }), { subtotal: 6000, now: VAL }).bonusPoints, 0);
});

test("Bad bonus settings are dropped or tidied", () => {
  const R2 = withBonuses({ id: "b1", name: "", from: "2027-02-14" }, { id: "b2", name: "Back to front", from: "2027-02-14", to: "2027-02-01" },
    { id: "b3", name: "Huge", from: "2027-02-14", kind: "multiply", value: 50, days: [0, 1, 2, 3, 4, 5, 6], branches: ["Shoreditch", "Angel", "Victoria", "Nowhere"] });
  assert.equal(R2.bonuses.length, 1);
  assert.equal(R2.bonuses[0].value, 10, "×10 at most");
  assert.deepEqual(R2.bonuses[0].days, [], "every day");
  assert.deepEqual(R2.bonuses[0].branches, [], "every branch");
  assert.equal(R2.bonuses[0].to, "2027-02-14", "one-day bonus");
});

test("bonus: no stacking with Koban use unless the bonus allows it (Letter 1)", () => {
  const val = { id: "val", name: "Valentine's Day", from: "2027-02-14", to: "2027-02-14", kind: "multiply", value: 2 };
  const m = { tier: "member", points: 2350, welcome_left: 0, joined_at: "2026-12-01T12:00:00Z" };
  const off = normRules({ bonuses: [val] });
  const q1 = quoteVisit(m, off, { subtotal: 8000, take: "koban", amount: 1000, now: "2027-02-14T19:30:00.000Z" });
  assert.equal(q1.ok, true); assert.equal(q1.bonusPoints, 0); assert.equal(q1.pointsEarned, 70);
  const q2 = quoteVisit(m, off, { subtotal: 8000, take: "none", now: "2027-02-14T19:30:00.000Z" });
  assert.equal(q2.pointsEarned, 160);
  const on = normRules({ bonuses: [{ ...val, withKoban: true }] });
  const q3 = quoteVisit(m, on, { subtotal: 8000, take: "koban", amount: 1000, now: "2027-02-14T19:30:00.000Z" });
  assert.equal(q3.bonusPoints, 70); assert.equal(q3.pointsEarned, 140);
});

/* ---------- guest redeem codes and log-in (17 Dec 2026) ---------- */

test("redeem: guest can ask for £1 steps up to what staff could take off", () => {
  const m = member({ points: 2350 });
  assert.deepEqual(redeemCheck(m, R, 1000, NOW), { ok: true, amount: 1000, source: "earned" });
  assert.equal(redeemCheck(m, R, 1100, NOW).ok, false);          // £10 cap on earned Koban
  assert.equal(redeemCheck(m, R, 550, NOW).code, "amount");       // £1 steps only
  assert.equal(redeemCheck(m, R, 0, NOW).code, "amount");
});

test("redeem: welcome bonus from the next visit, up to £5; not on the joining day", () => {
  const joinedToday = member({ points: 500, welcome_left: 500, joined_at: NOW });
  assert.equal(redeemCheck(joinedToday, R, 500, NOW).code, "welcome_locked");
  const next = member({ points: 500, welcome_left: 500 });
  assert.deepEqual(redeemCheck(next, R, 500, NOW), { ok: true, amount: 500, source: "welcome" });
  assert.equal(redeemCheck(next, R, 600, NOW).ok, false);
  assert.equal(redeemCheck(member({ points: 60 }), R, 100, NOW).code, "too_few");
});

test("staff search: a 6-number redeem code or its QR, member codes and mobiles still work", () => {
  assert.deepEqual(parseLookup("482 913"), { redeem: "482913" });
  assert.deepEqual(parseLookup("C35R-482913"), { redeem: "482913" });
  assert.deepEqual(parseLookup("a 4821"), { code: "A4821" });
  assert.deepEqual(parseLookup("0123"), { last4: "0123" });
  assert.deepEqual(parseLookup("07700 900123"), { mobileDigits: "447700900123" });
});

test("login history shows the phone type only", () => {
  assert.equal(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"), "iPhone · Safari");
  assert.equal(deviceLabel("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"), "Android phone · Chrome");
  assert.equal(deviceLabel(""), "Unknown device");
});
