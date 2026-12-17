// Sanjugo Club database: tables, settings and shared helpers.
// Tables for later phases (draws, vouchers, events, links) are created now, so new modules switch on without moving data.
import { normRules, codeShow, showMobile, limits, londonDay, goldCheck, isGold, addMonths, bonusLabel } from "./rules.js";

export class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code || null; }
}

export function json(data, status = 200, extra) {
  const h = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  if (extra) for (const [k, v] of Object.entries(extra)) h.append(k, v);
  return new Response(JSON.stringify(data), { status, headers: h });
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS members (
    id TEXT PRIMARY KEY, code TEXT UNIQUE, first_name TEXT, last_name TEXT, mobile TEXT, email TEXT,
    birth_day INTEGER, birth_month INTEGER, birth_saved_at TEXT, branch TEXT, source TEXT,
    status TEXT NOT NULL DEFAULT 'active', tier TEXT NOT NULL DEFAULT 'member',
    gold_from TEXT, gold_until TEXT, gold_uses_left INTEGER NOT NULL DEFAULT 0 CHECK (gold_uses_left >= 0),
    points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0), welcome_left INTEGER NOT NULL DEFAULT 0 CHECK (welcome_left >= 0 AND welcome_left <= points),
    card_hash TEXT, marketing INTEGER NOT NULL DEFAULT 0, marketing_at TEXT, terms_version TEXT, terms_at TEXT,
    joined_at TEXT NOT NULL, last_visit_at TEXT, last_earn_at TEXT, last_login_at TEXT, closed_at TEXT, note TEXT)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS members_mobile ON members(mobile) WHERE mobile IS NOT NULL AND status <> 'closed'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS members_email ON members(email) WHERE email IS NOT NULL AND status <> 'closed'`,
  `CREATE INDEX IF NOT EXISTS members_card ON members(card_hash)`,
  `CREATE TABLE IF NOT EXISTS visits (
    id TEXT PRIMARY KEY, member_id TEXT NOT NULL, branch TEXT NOT NULL, receipt TEXT NOT NULL,
    subtotal_p INTEGER NOT NULL, take TEXT NOT NULL DEFAULT 'none', discount_p INTEGER NOT NULL DEFAULT 0,
    koban_used INTEGER NOT NULL DEFAULT 0, welcome_used INTEGER NOT NULL DEFAULT 0, gold_use INTEGER NOT NULL DEFAULT 0, booked INTEGER NOT NULL DEFAULT 0,
    earn_base_p INTEGER NOT NULL, rate REAL NOT NULL, points_earned INTEGER NOT NULL, flagged INTEGER NOT NULL DEFAULT 0,
    upgraded INTEGER NOT NULL DEFAULT 0, voucher_id TEXT, staff_id TEXT, staff_name TEXT, device_id TEXT, source TEXT NOT NULL DEFAULT 'staff',
    day TEXT NOT NULL, created_at TEXT NOT NULL, undone_at TEXT, undone_by TEXT)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS visits_receipt ON visits(branch, receipt) WHERE undone_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS visits_member ON visits(member_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS visits_day ON visits(day)`,
  `CREATE TABLE IF NOT EXISTS ledger (
    id TEXT PRIMARY KEY, member_id TEXT NOT NULL, kind TEXT NOT NULL, points INTEGER NOT NULL, welcome INTEGER NOT NULL DEFAULT 0,
    visit_id TEXT, by_kind TEXT, by_id TEXT, by_name TEXT, branch TEXT, note TEXT, created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ledger_member ON ledger(member_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS staff (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, branch TEXT, role TEXT NOT NULL DEFAULT 'staff', pin_lookup TEXT,
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, created_by TEXT, last_used_at TEXT)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS staff_pin ON staff(pin_lookup) WHERE active = 1`,
  `CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, branch TEXT NOT NULL, setup_hash TEXT, setup_until TEXT, token_hash TEXT,
    revoked INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, created_by TEXT, ready_at TEXT, last_used_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS vouchers (
    id TEXT PRIMARY KEY, member_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, value_p INTEGER NOT NULL DEFAULT 0,
    valid_from TEXT, valid_to TEXT, used_visit_id TEXT, used_at TEXT, created_at TEXT NOT NULL, void INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS draws (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, period TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', prize TEXT,
    winner_entry_id TEXT, drawn_at TEXT, drawn_by TEXT, record TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS draw_entries (
    id TEXT PRIMARY KEY, draw_id TEXT NOT NULL, member_id TEXT, name TEXT, mobile TEXT, email TEXT, source TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS draw_member ON draw_entries(draw_id, member_id) WHERE member_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS audit (
    id TEXT PRIMARY KEY, at TEXT NOT NULL, who_kind TEXT NOT NULL, who_id TEXT, who_name TEXT, action TEXT NOT NULL,
    member_id TEXT, visit_id TEXT, branch TEXT, detail TEXT)`,
  `CREATE INDEX IF NOT EXISTS audit_at ON audit(at)`,
  `CREATE INDEX IF NOT EXISTS audit_member ON audit(member_id)`,
  `CREATE TABLE IF NOT EXISTS settings (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT, updated_by TEXT)`,
  `CREATE TABLE IF NOT EXISTS hits (k TEXT PRIMARY KEY, n INTEGER NOT NULL, until TEXT NOT NULL)`,
  // Later: webhooks in (OpenTable, Wallet, gift cards) and links to other systems' guest ids.
  `CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, source TEXT NOT NULL, ext_id TEXT NOT NULL, kind TEXT, body TEXT, status TEXT, created_at TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS events_ext ON events(source, ext_id)`,
  `CREATE TABLE IF NOT EXISTS links (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, system TEXT NOT NULL, place TEXT, ext_id TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS links_ext ON links(system, place, ext_id)`,
  `CREATE INDEX IF NOT EXISTS links_member ON links(member_id, system)`,
  // Connections (src/connect.js): bookings from OpenTable & co., and member changes waiting to be sent to them.
  `CREATE TABLE IF NOT EXISTS bookings (id TEXT PRIMARY KEY, system TEXT NOT NULL, ext_id TEXT NOT NULL, member_id TEXT, guest_ext_id TEXT, place TEXT, branch TEXT,
    at TEXT, day TEXT, party INTEGER, status TEXT, updated_at TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS bookings_ext ON bookings(system, ext_id)`,
  `CREATE INDEX IF NOT EXISTS bookings_member ON bookings(member_id, day)`,
  `CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, system TEXT NOT NULL, member_id TEXT NOT NULL, why TEXT, status TEXT NOT NULL DEFAULT 'pending',
    tries INTEGER NOT NULL DEFAULT 0, error TEXT, created_at TEXT NOT NULL, done_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS outbox_status ON outbox(status, created_at)`,
  // Short set-up codes (6 numbers, 1 hour) — typed on a new staff device instead of opening the long link.
  `CREATE TABLE IF NOT EXISTS device_codes (hash TEXT PRIMARY KEY, device_id TEXT NOT NULL, until TEXT NOT NULL)`,
  // Guest logins: one row per phone a guest is logged in on (its own key), kept as their login history.
  //   how: join | code (6-number login code) | staff (QR from the staff page) | manager (Creator Studio) | before (opened before login history existed, Dec 2026)
  `CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, how TEXT NOT NULL, by_name TEXT, device TEXT,
    created_at TEXT NOT NULL, last_seen_at TEXT, ended_at TEXT, end_reason TEXT)`,
  `CREATE INDEX IF NOT EXISTS sessions_member ON sessions(member_id, created_at)`,
  // One-time ways in: 6-number login codes (10 minutes) and card links from staff or managers (30 minutes, work once).
  `CREATE TABLE IF NOT EXISTS login_codes (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, kind TEXT NOT NULL, secret_hash TEXT NOT NULL, by_name TEXT,
    until TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, used_at TEXT, created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS login_codes_member ON login_codes(member_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS login_codes_secret ON login_codes(secret_hash)`,
  // Redeem codes: a guest picks how much to take off on My Card, gets a QR + 6-number code, and staff scan or type it.
  `CREATE TABLE IF NOT EXISTS redeems (id TEXT PRIMARY KEY, code TEXT NOT NULL, member_id TEXT NOT NULL, amount_p INTEGER NOT NULL,
    created_at TEXT NOT NULL, until TEXT NOT NULL, used_at TEXT, visit_id TEXT, cancelled_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS redeems_code ON redeems(code, until)`,
  `CREATE INDEX IF NOT EXISTS redeems_member ON redeems(member_id, created_at)`,
];

// Columns added after the first launch (CREATE TABLE IF NOT EXISTS doesn't add them to tables that already exist).
const ADD_COLUMNS = [
  ["visits", "bonus_id", "TEXT"],                                // which bonus Koban campaign this visit got (Settings → Bonus Koban)
  ["visits", "bonus_points", "INTEGER NOT NULL DEFAULT 0"],     // how many of points_earned came from it
];
async function addColumns(env) {
  for (const [t, c, type] of ADD_COLUMNS) {
    const { results } = await env.DB.prepare(`PRAGMA table_info(${t})`).all();
    if ((results || []).some((r) => r.name === c)) continue;
    await env.DB.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${type}`).run().catch((e) => { if (!/duplicate column/i.test(String(e.message))) throw e; });
  }
}

let schemaReady = null;
export function ensureSchema(env) {
  if (!schemaReady) schemaReady = env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s))).then(() => addColumns(env)).catch((e) => { schemaReady = null; throw e; });
  return schemaReady;
}

export const nowIso = () => new Date().toISOString();
export function uid(prefix) {
  const b = crypto.getRandomValues(new Uint8Array(10));
  return prefix + "_" + Array.from(b, (x) => x.toString(36).padStart(2, "0")).join("").slice(0, 16);
}
export function randToken() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export async function sha256hex(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, "0")).join("");
}
export async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
  return Array.from(new Uint8Array(sig), (x) => x.toString(16).padStart(2, "0")).join("");
}
export function pepper(env) {
  if (!env.PIN_PEPPER || env.PIN_PEPPER.length < 16) throw new HttpError(500, "Staff PINs aren't set up on the server yet (PIN_PEPPER secret).");
  return env.PIN_PEPPER;
}
export const pinLookup = (env, pin) => hmacHex(pepper(env), "pin:" + pin);

export async function getRules(env) {
  const row = await env.DB.prepare("SELECT data FROM settings WHERE id = 'rules'").first();
  let saved = {};
  try { saved = row ? JSON.parse(row.data) : {}; } catch (e) {}
  return normRules(saved);
}

// What guests and staff pages need to know about the rules.
export const publicRules = (r) => ({
  unit: r.unit, open: r.open, welcome: r.welcome, welcomeCap: r.welcomeCap, welcomeSameVisit: r.welcomeSameVisit,
  rate: r.rate, goldRate: r.goldRate, minBill: r.minBill, step: r.step, earnedCap: r.earnedCap,
  goldSpend: r.goldSpend, goldMonths: r.goldMonths, goldUses: r.goldUses, goldPercent: r.goldPercent, goldNeedsBooking: r.goldNeedsBooking, flagOver: r.flagOver,
  undoMinutes: r.undoMinutes, expiryMonths: r.expiryMonths, branches: r.branches,
  termsVersion: r.termsVersion, terms: r.terms, privacy: r.privacy, marketingText: r.marketingText,
  loginOnScreen: r.loginOnScreen, redeemMinutes: r.redeemMinutes,
  // Bonus Koban campaigns running now or coming up (guests' cards show the ones marked "show"; managers see all in Settings → Bonus Koban).
  bonuses: (r.bonuses || []).filter((b) => b.on && b.to >= londonDay()).map((b) => ({ id: b.id, name: b.name, from: b.from, to: b.to, kind: b.kind, value: b.value,
    label: bonusLabel(b, r.unit), days: b.days, branches: b.branches, who: b.who, minBill: b.minBill, cap: b.cap, show: b.show, withKoban: b.withKoban })),
});

export const branchByName = (r, name) => r.branches.find((b) => b.name.toLowerCase() === String(name || "").trim().toLowerCase()) || null;

// A new member code: branch letter + 4 digits, never reused.
export async function newCode(env, letter) {
  for (let i = 0; i < 30; i++) {
    const n = 1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000);
    const code = letter + n;
    const hit = await env.DB.prepare("SELECT 1 FROM members WHERE code = ?1").bind(code).first();
    if (!hit) return code;
  }
  throw new HttpError(500, "Couldn't make a member code — try again.");
}

// Finds what someone typed or scanned: a member code (A4821 / "A 4821"), a full mobile, or the last 4 digits of one.
// Also a guest's redeem code from My Card: 6 numbers ("482 913"), or its QR ("C35R-482913").
export function parseLookup(q) {
  const s = String(q || "").trim();
  const rd = s.toUpperCase().replace(/[\s-]/g, "").match(/^(?:C35R)?(\d{6})$/);
  if (rd) return { redeem: rd[1] };
  const code = s.toUpperCase().replace(/[^A-Z0-9]/g, "").match(/^([A-Z])(\d{4})$/);
  if (code) return { code: code[1] + code[2] };
  const d = s.replace(/\D/g, "");
  if (d.length === 4) return { last4: d };
  if (d.length >= 10) return { mobileDigits: d.startsWith("0") ? "44" + d.slice(1) : d };
  return null;
}

export async function limitHit(env, key, max, windowSec) {
  const slot = Math.floor(Date.now() / 1000 / windowSec);
  const r = await env.DB.prepare("INSERT INTO hits (k, n, until) VALUES (?1, 1, ?2) ON CONFLICT(k) DO UPDATE SET n = n + 1 RETURNING n")
    .bind(key + ":" + slot, new Date((slot + 1) * windowSec * 1000).toISOString()).first();
  return r ? r.n : 1;
}
export async function rateLimit(env, key, max, windowSec, msg) {
  if ((await limitHit(env, key, max, windowSec)) > max) throw new HttpError(429, msg || "Too many tries — wait a few minutes and try again.");
}

export function auditStmt(env, a) {
  return env.DB.prepare("INSERT INTO audit (id, at, who_kind, who_id, who_name, action, member_id, visit_id, branch, detail) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)")
    .bind(uid("au"), a.at || nowIso(), a.who.kind, a.who.id || null, a.who.name || null, a.action, a.member || null, a.visit || null, a.branch || null, a.detail ? JSON.stringify(a.detail) : null);
}
export function ledgerStmt(env, l) {
  return env.DB.prepare("INSERT INTO ledger (id, member_id, kind, points, welcome, visit_id, by_kind, by_id, by_name, branch, note, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)")
    .bind(uid("lg"), l.member, l.kind, l.points, l.welcome || 0, l.visit || null, l.by ? l.by.kind : null, l.by ? l.by.id || null : null, l.by ? l.by.name || null : null, l.branch || null, l.note || null, l.at || nowIso());
}

// Prize-draw entries (one per member per draw), monthly and annual. Managers pick winners in Creator Studio → Sanjugo Club → Prize draws.
export function drawEntryStmts(env, memberId, source, at) {
  const t = at || nowIso();
  const month = londonDay(t).slice(0, 7), year = month.slice(0, 4);
  const out = [];
  for (const [id, kind, period] of [["monthly-" + month, "monthly", month], ["annual-" + year, "annual", year]]) {
    out.push(env.DB.prepare("INSERT OR IGNORE INTO draws (id, kind, period, status, created_at) VALUES (?1, ?2, ?3, 'open', ?4)").bind(id, kind, period, t));
    // Only while that draw is open: once a winner is picked, the draw is closed.
    out.push(env.DB.prepare("INSERT OR IGNORE INTO draw_entries (id, draw_id, member_id, source, created_at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM draws WHERE id = ?2 AND status = 'open')").bind(uid("de"), id, memberId, source, t));
  }
  return out;
}

/* ---------- guest logins ---------- */

// "iPhone · Safari" — shown in the member's login history in Creator Studio. Nothing else about the phone is kept.
export function deviceLabel(ua) {
  const s = String(ua || "");
  const dev = /iPad/.test(s) ? "iPad" : /iPhone/.test(s) ? "iPhone" : /Android/.test(s) ? (/Mobile/.test(s) ? "Android phone" : "Android tablet")
    : /Macintosh/.test(s) ? "Mac" : /Windows/.test(s) ? "Windows PC" : /CrOS/.test(s) ? "Chromebook" : /Linux/.test(s) ? "Linux" : "Unknown device";
  const br = /Edg\//.test(s) ? "Edge" : /SamsungBrowser/.test(s) ? "Samsung Internet" : /CriOS|Chrome\//.test(s) ? "Chrome" : /FxiOS|Firefox\//.test(s) ? "Firefox" : /Safari\//.test(s) ? "Safari" : "";
  return br ? dev + " · " + br : dev;
}

// A guest can be logged in on a few phones at once; the oldest is logged out when they log in on one more.
export const MAX_PHONES = 5;
export async function sessionStmts(env, memberId, how, request, byName) {
  const token = randToken(), at = nowIso();
  return {
    token,
    stmts: [
      env.DB.prepare(`UPDATE sessions SET ended_at = ?2, end_reason = 'too_many' WHERE member_id = ?1 AND ended_at IS NULL
        AND id NOT IN (SELECT id FROM sessions WHERE member_id = ?1 AND ended_at IS NULL ORDER BY created_at DESC LIMIT ?3)`).bind(memberId, at, MAX_PHONES - 1),
      env.DB.prepare("INSERT INTO sessions (id, member_id, token_hash, how, by_name, device, created_at, last_seen_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)")
        .bind(uid("se"), memberId, await sha256hex(token), how, byName || null, deviceLabel(request && request.headers.get("User-Agent")), at),
    ],
  };
}

// A one-time link that opens a member's card on a phone (staff page or Creator Studio). Works once, for 30 minutes.
export async function cardLinkStmt(env, memberId, kind, byName) {
  const ticket = randToken();
  return {
    ticket,
    stmt: env.DB.prepare("INSERT INTO login_codes (id, member_id, kind, secret_hash, by_name, until, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
      .bind(uid("lc"), memberId, kind, await sha256hex("lt:" + ticket), byName || null, new Date(Date.now() + 30 * 60000).toISOString(), nowIso()),
  };
}

// The guest's open redeem code, if they have one.
export async function openRedeem(env, memberId) {
  const r = await env.DB.prepare("SELECT id, code, amount_p, until FROM redeems WHERE member_id = ?1 AND used_at IS NULL AND cancelled_at IS NULL AND until > ?2 ORDER BY created_at DESC LIMIT 1")
    .bind(memberId, nowIso()).first();
  return r ? { id: r.id, code: r.code, amount: r.amount_p, until: r.until } : null;
}

// Eligible spend in the last 12 months (what earned Koban: food and drink, less anything taken off).
export async function spend12(env, memberId) {
  const r = await env.DB.prepare("SELECT COALESCE(SUM(earn_base_p), 0) AS s FROM visits WHERE member_id = ?1 AND undone_at IS NULL AND created_at >= ?2")
    .bind(memberId, new Date(Date.now() - 365 * 864e5).toISOString()).first();
  return (r && r.s) || 0;
}

// Gold re-check when a Gold year has ended (also runs nightly in the next phase).
export async function refreshGold(env, m, rules) {
  if (m.tier !== "gold" || !m.gold_until || new Date(m.gold_until) > new Date()) return m;
  const g = goldCheck(m, await spend12(env, m.id), rules);
  if (!g.changed) return m;
  await env.DB.batch([
    env.DB.prepare("UPDATE members SET tier = ?2, gold_from = ?3, gold_until = ?4, gold_uses_left = ?5 WHERE id = ?1").bind(m.id, g.tier, g.gold_from, g.gold_until, g.gold_uses_left),
    auditStmt(env, { who: { kind: "system", name: "Gold re-check" }, action: g.renewed ? "gold_renewed" : "gold_ended", member: m.id }),
  ]);
  return Object.assign({}, m, { tier: g.tier, gold_from: g.gold_from, gold_until: g.gold_until, gold_uses_left: g.gold_uses_left });
}

// The member as the card page and the staff page see them.
export async function memberView(env, m, rules, opts = {}) {
  const L = limits(m, rules);
  const gold = isGold(m);
  const s12 = await spend12(env, m.id);
  const out = {
    id: m.id, code: m.code, codeShow: codeShow(m.code), firstName: m.first_name || "", lastName: m.last_name || "",
    branch: m.branch || "", tier: gold ? "gold" : "member", goldUntil: gold ? m.gold_until : null, goldUsesLeft: L.goldUsesLeft,
    points: m.points, worth: m.points, earned: L.earned, welcomeLeft: L.welcomeLeft, welcomeLocked: L.welcomeLocked,
    welcomeAvail: L.welcomeAvail, earnedAvail: L.earnedAvail, maxOff: L.maxOff, rate: L.rate,
    spend12: s12, toGold: gold ? 0 : Math.max(0, Math.round(rules.goldSpend * 100) - s12),
    expires: m.last_earn_at ? addMonths(m.last_earn_at, rules.expiryMonths) : null,
    joined: m.joined_at, lastVisit: m.last_visit_at, status: m.status,
    marketing: !!m.marketing, birthDay: m.birth_day || null, birthMonth: m.birth_month || null, birthSavedAt: m.birth_saved_at || null,
    mobileEnd: m.mobile ? "•••• " + m.mobile.slice(-3) : "",
    redeem: await openRedeem(env, m.id),
  };
  if (!opts.staff) {
    // Which prize draws they're in now (My Card → Your perks).
    const month = londonDay().slice(0, 7), year = month.slice(0, 4);
    const { results: de } = await env.DB.prepare("SELECT draw_id FROM draw_entries WHERE member_id = ?1 AND draw_id IN (?2, ?3)").bind(m.id, "monthly-" + month, "annual-" + year).all();
    const ids = (de || []).map((x) => x.draw_id);
    out.draws = { month, year, inMonth: ids.includes("monthly-" + month), inYear: ids.includes("annual-" + year) };
  }
  if (opts.history !== false) {
    const { results } = await env.DB.prepare(`SELECT l.kind, l.points, l.welcome, l.note, l.created_at, l.branch, v.subtotal_p, v.take, v.discount_p, v.receipt
      FROM ledger l LEFT JOIN visits v ON v.id = l.visit_id WHERE l.member_id = ?1 ORDER BY l.created_at DESC LIMIT 25`).bind(m.id).all();
    out.history = (results || []).map((h) => ({ kind: h.kind, points: h.points, welcome: h.welcome, note: h.note || "", at: h.created_at, branch: h.branch || "",
      bill: h.subtotal_p, take: h.take, off: h.discount_p }));
  }
  if (opts.staff) {
    out.mobile = showMobile(m.mobile); out.visitsToday = 0;
    const t = await env.DB.prepare("SELECT COUNT(*) AS n FROM visits WHERE member_id = ?1 AND day = ?2 AND undone_at IS NULL").bind(m.id, londonDay()).first();
    out.visitsToday = (t && t.n) || 0;
    const v = await env.DB.prepare("SELECT COUNT(*) AS n FROM visits WHERE member_id = ?1 AND undone_at IS NULL").bind(m.id).first();
    out.visits = (v && v.n) || 0;
  }
  return out;
}

// Leaving / deletion: personal details are wiped, the numbers stay (anonymous) for the accounts.
// Links to other systems' guest ids go too (the caller then runs afterMemberChange, which finds no link and sends nothing).
export async function closeMember(env, m, who, why) {
  const at = nowIso();
  await env.DB.batch([
    ...(m.points ? [ledgerStmt(env, { member: m.id, kind: "closed", points: -m.points, welcome: -m.welcome_left, by: who, note: why })] : []),
    env.DB.prepare(`UPDATE members SET first_name = NULL, last_name = NULL, mobile = NULL, email = NULL, birth_day = NULL, birth_month = NULL, card_hash = NULL,
      marketing = 0, points = 0, welcome_left = 0, tier = 'member', gold_uses_left = 0, status = 'closed', closed_at = ?2 WHERE id = ?1`).bind(m.id, at),
    env.DB.prepare("DELETE FROM draw_entries WHERE member_id = ?1").bind(m.id),
    env.DB.prepare("DELETE FROM links WHERE member_id = ?1").bind(m.id),
    env.DB.prepare("UPDATE sessions SET ended_at = ?2, end_reason = 'closed' WHERE member_id = ?1 AND ended_at IS NULL").bind(m.id, at),
    env.DB.prepare("DELETE FROM login_codes WHERE member_id = ?1").bind(m.id),
    env.DB.prepare("UPDATE redeems SET cancelled_at = ?2 WHERE member_id = ?1 AND used_at IS NULL AND cancelled_at IS NULL").bind(m.id, at),
    env.DB.prepare("UPDATE bookings SET member_id = NULL WHERE member_id = ?1").bind(m.id),
    env.DB.prepare("DELETE FROM outbox WHERE member_id = ?1 AND status = 'pending'").bind(m.id),
    auditStmt(env, { who, action: "closed", member: m.id, detail: { why } }),
  ]);
}
