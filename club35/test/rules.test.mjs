// The worked examples from Letter 1 §4 and the Letter 2 Phase 4 test cases.  Run: node --test club35/test
import test from "node:test";
import assert from "node:assert/strict";
import { normRules, quoteVisit, limits, goldCheck, welcomeUnlocked, normMobile, parseBirthday, pence } from "../src/rules.js";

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
