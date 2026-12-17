// Sanjugo Club — its own Cloudflare app (Worker + D1).
//   Guests:   /            landing, join (#join), My Card (#card), terms, privacy  → /api/info, /api/join, /api/card
//   Staff:    /staff       branch phone or iPad, staff PIN on every action        → /api/staff/*
//   Managers: Creator Studio → Sanjugo Club, through the AdminApi service binding (not reachable from the internet).
import { WorkerEntrypoint } from "cloudflare:workers";
import { quoteVisit, goldCheck, normMobile, normEmail, parseBirthday, pence, londonDay, bonusesToday, bonusLabel, redeemCheck } from "./rules.js";
import {
  HttpError, json, ensureSchema, nowIso, uid, randToken, sha256hex, hmacHex, pepper, getRules, publicRules, branchByName, newCode, parseLookup,
  rateLimit, limitHit, auditStmt, ledgerStmt, drawEntryStmts, spend12, refreshGold, memberView, pinLookup, closeMember,
  deviceLabel, sessionStmts, cardLinkStmt, openRedeem,
} from "./db.js";
import { adminRoute } from "./admin.js";
import { recordVisit, undoVisit, cleanReceipt } from "./visit.js";
import { hookIn, afterMemberChange, runOutbox, bookingToday } from "./connect.js";

const CARD_COOKIE = "c35_card";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const p = url.pathname;
    // Short links for posters and table cards.
    if (p === "/join" || p === "/join/") return Response.redirect(url.origin + "/" + url.search + "#join", 302);
    if (p === "/card" || p === "/terms" || p === "/privacy") return Response.redirect(url.origin + "/" + url.search + "#" + p.slice(1), 302);
    if (!p.startsWith("/api/")) return env.ASSETS.fetch(request);
    // Webhooks from connected systems (OpenTable later). 404 until a connection is switched on — see src/connect.js.
    if (p.startsWith("/api/hooks/") && request.method === "POST") {
      try { await ensureSchema(env); return await hookIn(request, env, p.slice("/api/hooks/".length).replace(/\/+$/, "")); }
      catch (e) { console.error(e); return json({ error: "Something went wrong." }, 500); }
    }

    // Changes must come from these pages, never from another website.
    if (request.method !== "GET" && request.method !== "HEAD") {
      const origin = request.headers.get("Origin");
      if ((origin && origin !== url.origin) || request.headers.get("Sec-Fetch-Site") === "cross-site") return json({ error: "Blocked." }, 403);
    }
    try {
      await ensureSchema(env);
      if (p.startsWith("/api/staff/")) return await staffRoute(request, env, url);
      return await guestRoute(request, env, url);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      return json({ error: e instanceof HttpError ? e.message : "Something went wrong — try again.", code: e.code || null }, e.status || 500);
    }
  },
  // Sends member changes to connected systems. Only runs once the cron in wrangler.toml is switched on.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(ensureSchema(env).then(() => runOutbox(env)).catch((e) => console.error("outbox", e)));
  },
};

// Creator Studio calls this through its service binding: env.CLUB35.call(path, {method, query, body, who}).
export class AdminApi extends WorkerEntrypoint {
  async call(path, opts) {
    try {
      await ensureSchema(this.env);
      return { ok: true, data: await adminRoute(this.env, String(path || ""), opts || {}) };
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      return { ok: false, status: e.status || 500, error: e instanceof HttpError ? e.message : "Sanjugo Club error: " + (e.message || "unknown") };
    }
  }
}

const body = async (request) => (request.method === "POST" ? await request.json().catch(() => ({})) : {});
const ip = (request) => request.headers.get("CF-Connecting-IP") || "local";

/* ------------------------------ guests ------------------------------ */

function cardToken(request) {
  const h = request.headers.get("X-Card") || "";
  if (h.length >= 30) return h;
  const c = (request.headers.get("Cookie") || "").match(new RegExp("(?:^|;\\s*)" + CARD_COOKIE + "=([A-Za-z0-9_-]{30,})"));
  return c ? c[1] : "";
}
const cardCookie = (url, token) => ({ "Set-Cookie": `${CARD_COOKIE}=${token || ""}; Path=/api; Max-Age=${token ? 34560000 : 0}; HttpOnly; SameSite=Lax${url.protocol === "https:" ? "; Secure" : ""}` });

// The member logged in on this phone (each phone has its own key: a row in sessions).
async function memberByCard(request, env) {
  const t = cardToken(request);
  if (t.length < 30) return null;
  const h = await sha256hex(t), at = nowIso();
  let m = await env.DB.prepare(`SELECT m.*, s.id AS _sid, s.last_seen_at AS _seen, s.device AS _device FROM sessions s JOIN members m ON m.id = s.member_id
    WHERE s.token_hash = ?1 AND s.ended_at IS NULL AND m.status = 'active'`).bind(h).first();
  if (!m) {
    // Cards opened before login history existed (Dec 2026) had one key on the member row: move it into the login history the first time it's used.
    const old = await env.DB.prepare("SELECT * FROM members WHERE card_hash = ?1 AND status = 'active'").bind(h).first();
    if (!old) return null;
    const sid = uid("se"), device = deviceLabel(request.headers.get("User-Agent"));
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO sessions (id, member_id, token_hash, how, device, created_at, last_seen_at) VALUES (?1, ?2, ?3, 'before', ?4, ?5, ?6)")
        .bind(sid, old.id, h, device, old.joined_at, at),
      env.DB.prepare("UPDATE members SET card_hash = NULL WHERE id = ?1").bind(old.id),
    ]);
    m = Object.assign(old, { _sid: sid, _seen: at, _device: device });
  } else if (!m._seen || Date.now() - Date.parse(m._seen) > 3600e3) {
    await env.DB.prepare("UPDATE sessions SET last_seen_at = ?2 WHERE id = ?1").bind(m._sid, at).run();
  }
  return Object.assign(m, { _token: t });
}

// Finds a member from what they typed on the log-in screen: the mobile number or email they joined with.
async function memberByContact(env, raw) {
  const s = String(raw || "").trim();
  const email = s.includes("@") ? normEmail(s) : "";
  const mobile = email ? "" : normMobile(s);
  if (!email && !mobile) throw new HttpError(400, "Type the mobile number or email you joined with.");
  const m = await env.DB.prepare(`SELECT * FROM members WHERE ${email ? "email" : "mobile"} = ?1 AND status = 'active'`).bind(email || mobile).first();
  if (!m) throw new HttpError(404, `We can't find a Sanjugo Club card with that ${email ? "email" : "mobile number"}. Check it, or join free.`, "not_found");
  return m;
}
const loginCodeHash = (env, memberId, code) => hmacHex(pepper(env), "lc:" + memberId + ":" + code);

async function guestRoute(request, env, url) {
  const path = url.pathname.replace(/^\/api\//, "");
  const POST = request.method === "POST";
  const rules = await getRules(env);

  if (path === "info" && !POST) return json({ rules: publicRules(rules) });

  /* Team preview feedback (guest and staff pages): ideas and bugs go to Creator Studio → Sanjugo Club → Log / Overview. */
  if (path === "feedback" && POST) {
    const b = await body(request);
    await rateLimit(env, "feedback:" + ip(request), 30, 3600, "Thanks, that's plenty for now. Try again in an hour.");
    const text = String(b.text || "").trim().slice(0, 1500);
    if (text.length < 2) throw new HttpError(400, "Type what you think first.");
    const from = b.from === "staff" ? "staff" : "guest";
    let m = null, d = null;
    try { m = await memberByCard(request, env); } catch (e) { /* no card on this phone */ }
    if (from === "staff") { try { d = await deviceOf(request, env); } catch (e) { /* not a set-up device */ } }
    const name = String(b.name || "").trim().slice(0, 60) || (m ? [m.first_name, m.last_name].filter(Boolean).join(" ") : "");
    await auditStmt(env, { who: { kind: from, id: m && from === "guest" ? m.id : null, name: name || (from === "staff" ? "Staff" : "A guest") }, action: "feedback",
      member: m && from === "guest" ? m.id : null, branch: d ? d.branch : null,
      detail: { text, from, screen: String(b.screen || "").slice(0, 40), device: deviceLabel(request.headers.get("User-Agent")) } }).run();
    return json({ ok: true });
  }

  if (path === "join" && POST) {
    const b = await body(request);
    await rateLimit(env, "join:" + ip(request), 12, 3600, "Too many sign-ups from here — try again in an hour, or ask the team.");
    if (!rules.open) throw new HttpError(403, "Sanjugo Club sign-ups aren't open yet.");
    const first = String(b.firstName || "").trim().slice(0, 40), last = String(b.lastName || "").trim().slice(0, 40);
    if (!first || !last) throw new HttpError(400, "Please add your first and last name.");
    const mobile = normMobile(b.mobile);
    if (!mobile) throw new HttpError(400, "Please check your mobile number.");
    const email = normEmail(b.email);
    if (!email) throw new HttpError(400, "Please check your email address.");
    const branch = branchByName(rules, b.branch);
    if (!branch) throw new HttpError(400, "Please choose your Sanjugo.");
    if (b.agree !== true) throw new HttpError(400, "Please confirm you're 18 or over and agree to the Terms and Privacy Policy.");
    let bday = null;
    if (String(b.birthday || "").trim()) { bday = parseBirthday(b.birthday); if (!bday) throw new HttpError(400, "Type your birthday as day / month, like 14 / 03."); }
    const dup = await env.DB.prepare("SELECT mobile, email FROM members WHERE (mobile = ?1 OR email = ?2) AND status <> 'closed' LIMIT 1").bind(mobile, email).first();
    if (dup) throw new HttpError(409, `You're already a member with this ${dup.mobile === mobile ? "mobile number" : "email"}. Log in to open your card.`, "exists");

    const id = uid("m"), code = await newCode(env, branch.letter), at = nowIso();
    const sess = await sessionStmts(env, id, "join", request), token = sess.token;
    const src = String(b.src || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40) || "qr";
    const who = { kind: "guest", id, name: first + " " + last };
    try {
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO members (id, code, first_name, last_name, mobile, email, birth_day, birth_month, birth_saved_at, branch, source, points, welcome_left,
            card_hash, marketing, marketing_at, terms_version, terms_at, joined_at, last_login_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12, ?13, ?14, ?15, ?16, ?17, ?17, ?17)`)
          .bind(id, code, first, last, mobile, email, bday ? bday.day : null, bday ? bday.month : null, bday ? at : null, branch.name, src, rules.welcome,
            null, b.marketing ? 1 : 0, b.marketing ? at : null, rules.termsVersion, at),
        ...sess.stmts,
        ...(rules.welcome ? [ledgerStmt(env, { member: id, kind: "welcome", points: rules.welcome, welcome: rules.welcome, by: who, branch: branch.name, note: "Welcome bonus" })] : []),
        auditStmt(env, { who, action: "join", member: id, branch: branch.name, detail: { code, source: src, marketing: !!b.marketing, terms: rules.termsVersion } }),
        ...drawEntryStmts(env, id, "join", at),
      ]);
    } catch (e) {
      if (/UNIQUE/i.test(String(e.message))) throw new HttpError(409, "You're already a member. Log in to open your card.", "exists");
      throw e;
    }
    const m = await env.DB.prepare("SELECT * FROM members WHERE id = ?1").bind(id).first();
    await afterMemberChange(env, id, "join");
    return json({ token, card: await memberView(env, m, rules), rules: publicRules(rules) }, 200, cardCookie(url, token));
  }

  /* log in on a phone: a 6-number code (10 minutes, 5 tries), or a one-time link from the team.
     Demo mode (setting loginOnScreen): a mobile or email that's on a card signs straight in, no code. */
  if (path === "login/start" && POST) {
    const b = await body(request);
    await rateLimit(env, "login:" + ip(request), rules.loginOnScreen ? 30 : 10, 3600, "Too many tries from here. Wait an hour, or ask the team to open your card.");
    const m = await memberByContact(env, b.who);
    if (rules.loginOnScreen) {
      await rateLimit(env, "loginnum:" + m.id, 20, 3600, "Too many log-ins for this card. Wait an hour, or ask the team to open your card.");
      return logIn(request, env, url, rules, m, "number");
    }
    await rateLimit(env, "logincode:" + m.id, 5, 3600, "Too many codes for this card. Wait an hour, or ask the team to open your card.");
    const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000)), at = nowIso();
    await env.DB.batch([
      env.DB.prepare("UPDATE login_codes SET until = ?2 WHERE member_id = ?1 AND kind = 'code' AND used_at IS NULL AND until > ?2").bind(m.id, at), // only the newest code works
      env.DB.prepare("INSERT INTO login_codes (id, member_id, kind, secret_hash, until, created_at) VALUES (?1, ?2, 'code', ?3, ?4, ?5)")
        .bind(uid("lc"), m.id, await loginCodeHash(env, m.id, code), new Date(Date.now() + 10 * 60000).toISOString(), at),
      // No text or email sender yet (phase 2): the code goes in Creator Studio → Sanjugo Club → Log for the team to read out.
      auditStmt(env, { who: { kind: "guest", id: m.id, name: m.first_name }, action: "login_code", member: m.id,
        detail: { code, device: deviceLabel(request.headers.get("User-Agent")) } }),
    ]);
    return json({ ok: true, minutes: 10 });
  }
  if (path === "login/verify" && POST) {
    const b = await body(request);
    await rateLimit(env, "loginv:" + ip(request), 30, 3600, "Too many tries from here. Wait an hour, or ask the team to open your card.");
    const m = await memberByContact(env, b.who);
    const c = await env.DB.prepare("SELECT * FROM login_codes WHERE member_id = ?1 AND kind = 'code' AND used_at IS NULL AND until > ?2 ORDER BY created_at DESC LIMIT 1").bind(m.id, nowIso()).first();
    if (!c) throw new HttpError(400, "That code has run out. Ask for a new one.", "code_old");
    if (c.tries >= 5) throw new HttpError(429, "Too many wrong codes. Ask for a new one.", "code_old");
    const code = String(b.code || "").replace(/\D/g, "");
    if (code.length !== 6 || (await loginCodeHash(env, m.id, code)) !== c.secret_hash) {
      await env.DB.prepare("UPDATE login_codes SET tries = tries + 1 WHERE id = ?1").bind(c.id).run();
      const left = 4 - c.tries;
      throw new HttpError(400, left > 0 ? `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.` : "That code isn't right. Ask for a new one.", left > 0 ? "code_bad" : "code_old");
    }
    return logIn(request, env, url, rules, m, "code", null, env.DB.prepare("UPDATE login_codes SET used_at = ?2 WHERE id = ?1 AND used_at IS NULL").bind(c.id, nowIso()));
  }
  if (path === "login/link" && POST) {
    const b = await body(request);
    await rateLimit(env, "loginlink:" + ip(request), 30, 3600);
    const t = String(b.ticket || "");
    const c = t.length >= 30 ? await env.DB.prepare("SELECT * FROM login_codes WHERE secret_hash = ?1 AND kind IN ('staff_link', 'admin_link')").bind(await sha256hex("lt:" + t)).first() : null;
    if (!c || c.used_at || c.until < nowIso()) throw new HttpError(400, "This link has run out or was already used. Log in with a code, or ask the team for a new link.", "link_old");
    const m = await env.DB.prepare("SELECT * FROM members WHERE id = ?1 AND status = 'active'").bind(c.member_id).first();
    if (!m) throw new HttpError(400, "This card isn't active. Ask the team.", "link_old");
    // Used once: if two phones open the same link, only the first gets in.
    const u = await env.DB.prepare("UPDATE login_codes SET used_at = ?2 WHERE id = ?1 AND used_at IS NULL").bind(c.id, nowIso()).run();
    if (!u.meta || u.meta.changes !== 1) throw new HttpError(400, "This link was already used. Log in with a code, or ask the team for a new link.", "link_old");
    return logIn(request, env, url, rules, m, c.kind === "staff_link" ? "staff" : "manager", c.by_name);
  }

  if (path === "card" || path === "card/export") {
    const m = await memberByCard(request, env);
    if (!m) throw new HttpError(401, "No card on this phone.", "no_card");
    if (path === "card/export") {
      const { results: visits } = await env.DB.prepare("SELECT branch, receipt, subtotal_p, take, discount_p, points_earned, created_at, undone_at FROM visits WHERE member_id = ?1 ORDER BY created_at").bind(m.id).all();
      const { results: ledger } = await env.DB.prepare("SELECT kind, points, note, branch, created_at FROM ledger WHERE member_id = ?1 ORDER BY created_at").bind(m.id).all();
      const out = { exported: nowIso(), member: { code: m.code, firstName: m.first_name, lastName: m.last_name, mobile: m.mobile, email: m.email, birthDay: m.birth_day, birthMonth: m.birth_month,
        branch: m.branch, tier: m.tier, points: m.points, marketing: !!m.marketing, termsVersion: m.terms_version, termsAccepted: m.terms_at, joined: m.joined_at }, visits, ledger };
      return new Response(JSON.stringify(out, null, 2), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="sanjugo-club-${m.code}.json"`, "Cache-Control": "no-store" } });
    }
    let mm = await refreshGold(env, m, rules);
    if (!POST) {
      if (!m.last_login_at || londonDay(m.last_login_at) !== londonDay()) await env.DB.prepare("UPDATE members SET last_login_at = ?2 WHERE id = ?1").bind(m.id, nowIso()).run();
      return json({ card: await memberView(env, mm, rules), rules: publicRules(rules) }, 200, cardCookie(url, m._token));
    }
    const b = await body(request);
    const who = { kind: "guest", id: m.id, name: m.first_name };
    if (b.action === "marketing") {
      const on = !!b.on;
      await env.DB.batch([env.DB.prepare("UPDATE members SET marketing = ?2, marketing_at = ?3 WHERE id = ?1").bind(m.id, on ? 1 : 0, nowIso()),
        auditStmt(env, { who, action: on ? "offers_on" : "offers_off", member: m.id })]);
    } else if (b.action === "birthday") {
      if (m.birth_month) throw new HttpError(400, "Your birthday is already saved. To change it, ask the team.");
      const bd = parseBirthday(b.birthday);
      if (!bd) throw new HttpError(400, "Type it as day / month, like 14 / 03.");
      await env.DB.batch([env.DB.prepare("UPDATE members SET birth_day = ?2, birth_month = ?3, birth_saved_at = ?4 WHERE id = ?1").bind(m.id, bd.day, bd.month, nowIso()),
        auditStmt(env, { who, action: "birthday_added", member: m.id })]);
    } else if (b.action === "leave") {
      await closeMember(env, m, who, "Guest left Sanjugo Club from My Card");
      return json({ ok: true }, 200, cardCookie(url, ""));
    } else if (b.action === "logout" || b.action === "logout_all") {
      const all = b.action === "logout_all", at = nowIso();
      await env.DB.batch([
        all ? env.DB.prepare("UPDATE sessions SET ended_at = ?2, end_reason = 'logout_all' WHERE member_id = ?1 AND ended_at IS NULL").bind(m.id, at)
          : env.DB.prepare("UPDATE sessions SET ended_at = ?2, end_reason = 'logout' WHERE id = ?1").bind(m._sid, at),
        auditStmt(env, { who, action: all ? "logout_all" : "card_logout", member: m.id, detail: { device: m._device || "" } }),
      ]);
      return json({ ok: true }, 200, cardCookie(url, ""));
    } else if (b.action === "redeem") {
      // The guest picks how much to take off; staff scan the QR or type the 6 numbers, then add the bill and receipt as usual.
      if (!rules.open) throw new HttpError(403, "Sanjugo Club is paused just now. Ask the team.");
      const r = redeemCheck(mm, rules, pence(b.amount));
      if (!r.ok) throw new HttpError(400, r.error, r.code);
      await rateLimit(env, "redeem:" + m.id, 20, 3600, "Too many redeem codes. Wait a while, or ask the team.");
      const at = nowIso(), until = new Date(Date.now() + rules.redeemMinutes * 60000).toISOString();
      let code = "";
      for (let i = 0; i < 25 && !code; i++) {
        const c = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
        if (!(await env.DB.prepare("SELECT 1 FROM redeems WHERE code = ?1 AND until > ?2 AND used_at IS NULL AND cancelled_at IS NULL").bind(c, at).first())) code = c;
      }
      if (!code) throw new HttpError(500, "Couldn't make a code. Try again.");
      await env.DB.batch([
        env.DB.prepare("UPDATE redeems SET cancelled_at = ?2 WHERE member_id = ?1 AND used_at IS NULL AND cancelled_at IS NULL").bind(m.id, at), // one at a time
        env.DB.prepare("INSERT INTO redeems (id, code, member_id, amount_p, created_at, until) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").bind(uid("rd"), code, m.id, r.amount, at, until),
        auditStmt(env, { who, action: "redeem_made", member: m.id, detail: { code, off: r.amount, take: "koban" } }),
      ]);
      return json({ card: await memberView(env, mm, rules) });
    } else if (b.action === "redeem_cancel") {
      const at = nowIso();
      await env.DB.batch([
        env.DB.prepare("UPDATE redeems SET cancelled_at = ?2 WHERE member_id = ?1 AND used_at IS NULL AND cancelled_at IS NULL").bind(m.id, at),
        auditStmt(env, { who, action: "redeem_cancelled", member: m.id }),
      ]);
      return json({ card: await memberView(env, mm, rules) });
    } else throw new HttpError(400, "Unknown request");
    await afterMemberChange(env, m.id, b.action);
    mm = await env.DB.prepare("SELECT * FROM members WHERE id = ?1").bind(m.id).first();
    return json({ card: await memberView(env, mm, rules) });
  }
  throw new HttpError(404, "Not found");
}

// Puts the card on this phone: a new key (session), the login in the member's history, and the cookie.
async function logIn(request, env, url, rules, m, how, byName, extraStmt) {
  const s = await sessionStmts(env, m.id, how, request, byName), at = nowIso();
  await env.DB.batch([
    ...(extraStmt ? [extraStmt] : []),
    ...s.stmts,
    env.DB.prepare("UPDATE members SET last_login_at = ?2 WHERE id = ?1").bind(m.id, at),
    auditStmt(env, { who: { kind: "guest", id: m.id, name: m.first_name }, action: "card_login", member: m.id,
      detail: { how, by: byName || undefined, device: deviceLabel(request.headers.get("User-Agent")) } }),
  ]);
  const mm = await refreshGold(env, Object.assign(m, { last_login_at: at }), rules);
  return json({ token: s.token, card: await memberView(env, mm, rules), rules: publicRules(rules) }, 200, cardCookie(url, s.token));
}

/* ------------------------------ staff ------------------------------ */

async function deviceOf(request, env) {
  const t = request.headers.get("X-Device") || "";
  const d = t.length >= 30 ? await env.DB.prepare("SELECT * FROM devices WHERE token_hash = ?1").bind(await sha256hex(t)).first() : null;
  if (!d || d.revoked) throw new HttpError(401, "This device isn't set up for Sanjugo Club (or was switched off). Type a new set-up code from a manager.", "device_off");
  return d;
}
async function staffOf(request, env, dev) {
  const pin = String(request.headers.get("X-Pin") || "").trim();
  if (!/^\d{4}$/.test(pin)) throw new HttpError(401, "Type your staff PIN.", "pin");
  const fails = await env.DB.prepare("SELECT n FROM hits WHERE k = ?1").bind("pinfail:" + dev.id + ":" + Math.floor(Date.now() / 600000)).first();
  if (fails && fails.n >= 8) throw new HttpError(429, "Too many wrong PINs on this device — wait 10 minutes.", "pin_locked");
  const s = await env.DB.prepare("SELECT * FROM staff WHERE pin_lookup = ?1 AND active = 1").bind(await pinLookup(env, pin)).first();
  if (!s) { await limitHit(env, "pinfail:" + dev.id, 8, 600); throw new HttpError(401, "That PIN isn't right.", "pin"); }
  return s;
}

async function staffRoute(request, env, url) {
  const path = url.pathname.replace(/^\/api\/staff\//, "");
  const POST = request.method === "POST";
  if (path === "setup" && POST) {
    const b = await body(request);
    await rateLimit(env, "setup:" + ip(request), 20, 3600);
    const code = String(b.code || "").replace(/\s+/g, "");
    let d = null;
    if (/^\d{6}$/.test(code)) { // the short code typed on the device
      await rateLimit(env, "setupcode", 60, 3600); // across everyone, so 6 numbers can't be guessed
      const c = await env.DB.prepare("SELECT device_id FROM device_codes WHERE hash = ?1 AND until > ?2").bind(await sha256hex("dc:" + code), nowIso()).first();
      d = c ? await env.DB.prepare("SELECT * FROM devices WHERE id = ?1 AND revoked = 0").bind(c.device_id).first() : null;
      if (!d) throw new HttpError(400, "That set-up code isn't right or is over an hour old. Check it, or make a new one in Creator Studio.");
    } else {
      d = code.length >= 20 ? await env.DB.prepare("SELECT * FROM devices WHERE setup_hash = ?1 AND revoked = 0").bind(await sha256hex(code)).first() : null;
      if (!d || !d.setup_until || new Date(d.setup_until) < new Date()) throw new HttpError(400, "This set-up link has expired or was already used. Ask a manager for a new one.");
    }
    const token = randToken();
    await env.DB.batch([
      env.DB.prepare("UPDATE devices SET token_hash = ?2, setup_hash = NULL, setup_until = NULL, ready_at = ?3, last_used_at = ?3 WHERE id = ?1").bind(d.id, await sha256hex(token), nowIso()),
      env.DB.prepare("DELETE FROM device_codes WHERE device_id = ?1").bind(d.id),
      auditStmt(env, { who: { kind: "device", id: d.id, name: d.name }, action: "device_ready", branch: d.branch }),
    ]);
    return json({ token, device: { name: d.name, branch: d.branch } });
  }
  const dev = await deviceOf(request, env);
  const rules = await getRules(env);
  if (path === "me" && !POST) return json({ device: { name: dev.name, branch: dev.branch }, rules: publicRules(rules) });

  const st = await staffOf(request, env, dev);
  const who = { kind: "staff", id: st.id, name: st.name };
  await env.DB.batch([
    env.DB.prepare("UPDATE devices SET last_used_at = ?2 WHERE id = ?1").bind(dev.id, nowIso()),
    env.DB.prepare("UPDATE staff SET last_used_at = ?2 WHERE id = ?1").bind(st.id, nowIso()),
  ]);
  const b = await body(request);

  if (path === "unlock" && POST) return json({ staff: { id: st.id, name: st.name }, today: await deviceToday(env, dev, rules) });
  if (path === "today" && !POST) return json({ today: await deviceToday(env, dev, rules) });

  if (path === "find" && !POST) {
    const q = parseLookup(url.searchParams.get("q"));
    if (!q) throw new HttpError(400, "Type a member code like A4821, a 6-number redeem code, their mobile, or its last 4 digits.");
    let redeem = null;
    if (q.redeem) {
      const rd = await env.DB.prepare("SELECT * FROM redeems WHERE code = ?1 AND used_at IS NULL AND cancelled_at IS NULL AND until > ?2 ORDER BY created_at DESC LIMIT 1").bind(q.redeem, nowIso()).first();
      if (!rd) throw new HttpError(404, `That redeem code isn't valid. It may have run out (they last ${rules.redeemMinutes} minutes) or been used. Ask the guest to make a new one on My Card.`);
      redeem = { id: rd.id, code: rd.code, amount: rd.amount_p };
      q.id = rd.member_id;
    }
    const rows = q.id ? (await env.DB.prepare("SELECT * FROM members WHERE id = ?1 AND status <> 'closed'").bind(q.id).all()).results
      : q.code ? (await env.DB.prepare("SELECT * FROM members WHERE code = ?1 AND status <> 'closed'").bind(q.code).all()).results
      : q.mobileDigits ? (await env.DB.prepare("SELECT * FROM members WHERE mobile = ?1 AND status <> 'closed'").bind(q.mobileDigits).all()).results
      : (await env.DB.prepare("SELECT * FROM members WHERE mobile LIKE ?1 AND status <> 'closed' ORDER BY last_visit_at DESC LIMIT 12").bind("%" + q.last4).all()).results;
    return json({ results: (rows || []).map((m) => ({ id: m.id, codeShow: m.code.slice(0, 1) + " " + m.code.slice(1), firstName: m.first_name, lastName: m.last_name, mobileEnd: "•••• " + (m.mobile || "").slice(-3), points: m.points, status: m.status })), redeem });
  }

  const loadMember = async (id) => {
    const m = await env.DB.prepare("SELECT * FROM members WHERE id = ?1").bind(String(id || "")).first();
    if (!m || m.status === "closed") throw new HttpError(404, "Member not found.");
    if (m.status === "suspended") throw new HttpError(403, "This account is suspended — ask a manager.");
    return refreshGold(env, m, rules);
  };

  if (path === "member" && !POST) {
    const m = await loadMember(url.searchParams.get("id"));
    const view = await memberView(env, m, rules, { staff: true });
    view.booking = await bookingToday(env, m.id, dev.branch); // from OpenTable once connected; null until then
    // Bonus Koban campaigns that could apply to this guest here today; the staff page picks the biggest for the bill (same as quoteVisit).
    view.bonuses = bonusesToday(rules, { branch: dev.branch, gold: view.tier === "gold" }).map((x) => ({ id: x.id, name: x.name, kind: x.kind, value: x.value, minBill: x.minBill, cap: x.cap, withKoban: x.withKoban, label: bonusLabel(x, rules.unit) }));
    return json({ member: view });
  }

  if (path === "visit" && POST) {
    if (!rules.open) throw new HttpError(403, "Sanjugo Club is switched off in Settings.");
    const m = await loadMember(b.id);
    const receipt = cleanReceipt(b.receipt);
    const subtotal = pence(b.subtotal);
    if (!(subtotal > 0)) throw new HttpError(400, "Type the food and drink total (no service charge).", "bill");
    const r = await recordVisit(env, rules, { m, branch: dev.branch, receipt, subtotal, take: b.take || "none", amount: b.amount, booked: !!b.booked,
      staff: { id: st.id, name: st.name }, device: { id: dev.id, name: dev.name }, who, source: "staff" });
    const q = r.q;
    // The guest's redeem code (My Card → Redeem) is used up when Koban come off this bill.
    let redeemUsed = null;
    if (q.take === "koban") {
      const { results: used } = await env.DB.prepare("UPDATE redeems SET used_at = ?2, visit_id = ?3 WHERE member_id = ?1 AND used_at IS NULL AND cancelled_at IS NULL AND until > ?2 RETURNING code, amount_p")
        .bind(m.id, nowIso(), r.vid).all();
      if (used && used.length) {
        redeemUsed = used[0].code;
        await auditStmt(env, { who, action: "redeem_used", member: m.id, visit: r.vid, branch: dev.branch, detail: { code: used[0].code, asked: used[0].amount_p, off: q.discount, receipt, take: "koban" } }).run();
      }
    }
    await afterMemberChange(env, m.id, "visit");
    return json({ visit: { id: r.vid, receipt, subtotal: q.subtotal, take: q.take, off: q.discount, source: q.source, earned: q.pointsEarned, bonusPoints: q.bonusPoints, bonusName: q.bonusName,
      flagged: q.flagged, toPay: q.toPay, goldUp: r.goldUp, redeemUsed },
      member: await memberView(env, r.after, rules, { staff: true, history: false }) });
  }

  if (path === "undo" && POST) {
    const v = await env.DB.prepare("SELECT * FROM visits WHERE id = ?1").bind(String(b.visit || "")).first();
    if (!v || v.undone_at) throw new HttpError(404, "Nothing to undo.");
    if (v.branch !== dev.branch) throw new HttpError(403, "Undo it on a device at " + v.branch + ", or ask a manager.");
    if (Date.now() - Date.parse(v.created_at) > rules.undoMinutes * 60000) throw new HttpError(403, `Undo only works for ${rules.undoMinutes} minutes. A manager can undo it in Creator Studio (Sanjugo Club → the member → Visits).`);
    await undoVisit(env, rules, v, who);
    await afterMemberChange(env, v.member_id, "undo");
    return json({ ok: true, today: await deviceToday(env, dev, rules) });
  }

  if (path === "card-link" && POST) {
    const m = await loadMember(b.id);
    const l = await cardLinkStmt(env, m.id, "staff_link", st.name + " · " + dev.branch);
    await env.DB.batch([l.stmt, auditStmt(env, { who, action: "card_reopened", member: m.id, branch: dev.branch })]);
    return json({ url: url.origin + "/#open=" + l.ticket });
  }
  throw new HttpError(404, "Not found");
}

const timeOf = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });

async function deviceToday(env, dev, rules) {
  const { results } = await env.DB.prepare(`SELECT v.*, m.first_name, m.code FROM visits v LEFT JOIN members m ON m.id = v.member_id
    WHERE v.device_id = ?1 AND v.day = ?2 ORDER BY v.created_at DESC LIMIT 40`).bind(dev.id, londonDay()).all();
  const cut = Date.now() - rules.undoMinutes * 60000;
  return (results || []).map((v) => ({ id: v.id, name: v.first_name || "Member", code: v.code, receipt: v.receipt, subtotal: v.subtotal_p, take: v.take, off: v.discount_p,
    earned: v.points_earned, staff: v.staff_name, time: timeOf(v.created_at), undone: !!v.undone_at, flagged: !!v.flagged, canUndo: !v.undone_at && Date.parse(v.created_at) > cut }));
}
