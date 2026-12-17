// Sanjugo · Club 35 — its own Cloudflare app (Worker + D1).
//   Guests:   /            landing, join (#join), My Card (#card), terms, privacy  → /api/info, /api/join, /api/card
//   Staff:    /staff       branch phone or iPad, staff PIN on every action        → /api/staff/*
//   Managers: Creator Studio → Club 35, through the AdminApi service binding (not reachable from the internet).
import { WorkerEntrypoint } from "cloudflare:workers";
import { quoteVisit, goldCheck, normMobile, normEmail, parseBirthday, pence, londonDay } from "./rules.js";
import {
  HttpError, json, ensureSchema, nowIso, uid, randToken, sha256hex, getRules, publicRules, branchByName, newCode, parseLookup,
  rateLimit, limitHit, auditStmt, ledgerStmt, drawEntryStmts, spend12, refreshGold, memberView, pinLookup, closeMember,
} from "./db.js";
import { adminRoute } from "./admin.js";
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
      return { ok: false, status: e.status || 500, error: e instanceof HttpError ? e.message : "Club 35 error: " + (e.message || "unknown") };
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

async function memberByCard(request, env) {
  const t = cardToken(request);
  if (t.length < 30) return null;
  const m = await env.DB.prepare("SELECT * FROM members WHERE card_hash = ?1 AND status = 'active'").bind(await sha256hex(t)).first();
  return m ? Object.assign(m, { _token: t }) : null;
}

async function guestRoute(request, env, url) {
  const path = url.pathname.replace(/^\/api\//, "");
  const POST = request.method === "POST";
  const rules = await getRules(env);

  if (path === "info" && !POST) return json({ rules: publicRules(rules) });

  if (path === "join" && POST) {
    const b = await body(request);
    await rateLimit(env, "join:" + ip(request), 12, 3600, "Too many sign-ups from here — try again in an hour, or ask the team.");
    if (!rules.open) throw new HttpError(403, "Club 35 sign-ups aren't open yet.");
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
    if (dup) throw new HttpError(409, `You're already a member with this ${dup.mobile === mobile ? "mobile number" : "email"}. Ask the team to open your card on this phone.`, "exists");

    const id = uid("m"), code = await newCode(env, branch.letter), token = randToken(), at = nowIso();
    const src = String(b.src || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40) || "qr";
    const who = { kind: "guest", id, name: first + " " + last };
    try {
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO members (id, code, first_name, last_name, mobile, email, birth_day, birth_month, birth_saved_at, branch, source, points, welcome_left,
            card_hash, marketing, marketing_at, terms_version, terms_at, joined_at, last_login_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12, ?13, ?14, ?15, ?16, ?17, ?17, ?17)`)
          .bind(id, code, first, last, mobile, email, bday ? bday.day : null, bday ? bday.month : null, bday ? at : null, branch.name, src, rules.welcome,
            await sha256hex(token), b.marketing ? 1 : 0, b.marketing ? at : null, rules.termsVersion, at),
        ...(rules.welcome ? [ledgerStmt(env, { member: id, kind: "welcome", points: rules.welcome, welcome: rules.welcome, by: who, branch: branch.name, note: "Welcome bonus" })] : []),
        auditStmt(env, { who, action: "join", member: id, branch: branch.name, detail: { code, source: src, marketing: !!b.marketing, terms: rules.termsVersion } }),
        ...drawEntryStmts(env, id, "join", at),
      ]);
    } catch (e) {
      if (/UNIQUE/i.test(String(e.message))) throw new HttpError(409, "You're already a member. Ask the team to open your card on this phone.", "exists");
      throw e;
    }
    const m = await env.DB.prepare("SELECT * FROM members WHERE id = ?1").bind(id).first();
    await afterMemberChange(env, id, "join");
    return json({ token, card: await memberView(env, m, rules), rules: publicRules(rules) }, 200, cardCookie(url, token));
  }

  if (path === "card" || path === "card/export") {
    const m = await memberByCard(request, env);
    if (!m) throw new HttpError(401, "No card on this phone.", "no_card");
    if (path === "card/export") {
      const { results: visits } = await env.DB.prepare("SELECT branch, receipt, subtotal_p, take, discount_p, points_earned, created_at, undone_at FROM visits WHERE member_id = ?1 ORDER BY created_at").bind(m.id).all();
      const { results: ledger } = await env.DB.prepare("SELECT kind, points, note, branch, created_at FROM ledger WHERE member_id = ?1 ORDER BY created_at").bind(m.id).all();
      const out = { exported: nowIso(), member: { code: m.code, firstName: m.first_name, lastName: m.last_name, mobile: m.mobile, email: m.email, birthDay: m.birth_day, birthMonth: m.birth_month,
        branch: m.branch, tier: m.tier, points: m.points, marketing: !!m.marketing, termsVersion: m.terms_version, termsAccepted: m.terms_at, joined: m.joined_at }, visits, ledger };
      return new Response(JSON.stringify(out, null, 2), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="club35-${m.code}.json"`, "Cache-Control": "no-store" } });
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
      await closeMember(env, m, who, "Guest left Club 35 from My Card");
      return json({ ok: true }, 200, cardCookie(url, ""));
    } else throw new HttpError(400, "Unknown request");
    await afterMemberChange(env, m.id, b.action);
    mm = await env.DB.prepare("SELECT * FROM members WHERE id = ?1").bind(m.id).first();
    return json({ card: await memberView(env, mm, rules) });
  }
  throw new HttpError(404, "Not found");
}

/* ------------------------------ staff ------------------------------ */

async function deviceOf(request, env) {
  const t = request.headers.get("X-Device") || "";
  const d = t.length >= 30 ? await env.DB.prepare("SELECT * FROM devices WHERE token_hash = ?1").bind(await sha256hex(t)).first() : null;
  if (!d || d.revoked) throw new HttpError(401, "This device isn't set up for Club 35 (or was switched off). Ask a manager for a new set-up link.", "device_off");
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
    const code = String(b.code || "");
    const d = code.length >= 20 ? await env.DB.prepare("SELECT * FROM devices WHERE setup_hash = ?1 AND revoked = 0").bind(await sha256hex(code)).first() : null;
    if (!d || !d.setup_until || new Date(d.setup_until) < new Date()) throw new HttpError(400, "This set-up link has expired or was already used. Ask a manager for a new one.");
    const token = randToken();
    await env.DB.batch([
      env.DB.prepare("UPDATE devices SET token_hash = ?2, setup_hash = NULL, setup_until = NULL, ready_at = ?3, last_used_at = ?3 WHERE id = ?1").bind(d.id, await sha256hex(token), nowIso()),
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
    if (!q) throw new HttpError(400, "Type a member code like A4821, their mobile, or its last 4 digits.");
    const rows = q.code ? (await env.DB.prepare("SELECT * FROM members WHERE code = ?1 AND status <> 'closed'").bind(q.code).all()).results
      : q.mobileDigits ? (await env.DB.prepare("SELECT * FROM members WHERE mobile = ?1 AND status <> 'closed'").bind(q.mobileDigits).all()).results
      : (await env.DB.prepare("SELECT * FROM members WHERE mobile LIKE ?1 AND status <> 'closed' ORDER BY last_visit_at DESC LIMIT 12").bind("%" + q.last4).all()).results;
    return json({ results: (rows || []).map((m) => ({ id: m.id, codeShow: m.code.slice(0, 1) + " " + m.code.slice(1), firstName: m.first_name, lastName: m.last_name, mobileEnd: "•••• " + (m.mobile || "").slice(-3), points: m.points, status: m.status })) });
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
    return json({ member: view });
  }

  if (path === "visit" && POST) {
    if (!rules.open) throw new HttpError(403, "Club 35 is switched off in Settings.");
    const m = await loadMember(b.id);
    const receipt = String(b.receipt || "").trim().toUpperCase().replace(/\s+/g, "");
    if (!/^[A-Z0-9\-\/.#]{1,30}$/.test(receipt)) throw new HttpError(400, "Type the receipt number from the till.", "receipt");
    const subtotal = pence(b.subtotal);
    if (!(subtotal > 0)) throw new HttpError(400, "Type the food and drink total (no service charge).", "bill");
    const used = await env.DB.prepare("SELECT v.created_at, v.staff_name, m.code FROM visits v LEFT JOIN members m ON m.id = v.member_id WHERE v.branch = ?1 AND v.receipt = ?2 AND v.undone_at IS NULL").bind(dev.branch, receipt).first();
    if (used) throw new HttpError(409, `Receipt ${receipt} is already on Club 35 (${used.code ? used.code.slice(0, 1) + " " + used.code.slice(1) : "a member"}, ${timeOf(used.created_at)}${used.staff_name ? " by " + used.staff_name : ""}). One account per bill.`, "duplicate");
    const q = quoteVisit(m, rules, { subtotal, take: b.take || "none", amount: Math.round(+b.amount || 0), booked: !!b.booked });
    if (!q.ok) throw new HttpError(400, q.error, q.code);
    const vid = uid("v"), at = nowIso();
    const stmts = [
      env.DB.prepare(`INSERT INTO visits (id, member_id, branch, receipt, subtotal_p, take, discount_p, koban_used, welcome_used, gold_use, booked, earn_base_p, rate, points_earned, flagged,
          staff_id, staff_name, device_id, source, day, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, 'staff', ?19, ?20)`)
        .bind(vid, m.id, dev.branch, receipt, q.subtotal, q.take, q.discount, q.kobanUsed, q.welcomeUsed, q.goldUse, b.booked && q.goldUse ? 1 : 0, q.earnBase, q.rate, q.pointsEarned, q.flagged ? 1 : 0,
          st.id, st.name, dev.id, londonDay(at), at),
      env.DB.prepare(`UPDATE members SET points = points - ?2 + ?3, welcome_left = welcome_left - ?4, gold_uses_left = gold_uses_left - ?5, last_visit_at = ?6,
          last_earn_at = CASE WHEN ?3 > 0 THEN ?6 ELSE last_earn_at END WHERE id = ?1 AND status = 'active'`).bind(m.id, q.kobanUsed, q.pointsEarned, q.welcomeUsed, q.goldUse, at),
    ];
    if (q.kobanUsed) stmts.push(ledgerStmt(env, { member: m.id, kind: "use", points: -q.kobanUsed, welcome: -q.welcomeUsed, visit: vid, by: who, branch: dev.branch, at,
      note: (q.source === "welcome" ? "Welcome " : "") + rules.unit + " used: £" + (q.kobanUsed / 100).toFixed(2) + " off" }));
    if (q.pointsEarned) stmts.push(ledgerStmt(env, { member: m.id, kind: "earn", points: q.pointsEarned, visit: vid, by: who, branch: dev.branch, at, note: "Visit" }));
    stmts.push(auditStmt(env, { who, action: "visit", member: m.id, visit: vid, branch: dev.branch, at,
      detail: { receipt, subtotal: q.subtotal, take: q.take, off: q.discount, earned: q.pointsEarned, flagged: q.flagged, device: dev.name } }));
    stmts.push(...drawEntryStmts(env, m.id, "visit", at));
    try { await env.DB.batch(stmts); }
    catch (e) {
      if (/UNIQUE/i.test(String(e.message))) throw new HttpError(409, `Receipt ${receipt} is already on Club 35. One account per bill.`, "duplicate");
      if (/CHECK/i.test(String(e.message))) throw new HttpError(409, "Their balance just changed — open their card again.", "stale");
      throw e;
    }
    // Gold: reached £3,000 eligible spend in 12 months?
    let after = await env.DB.prepare("SELECT * FROM members WHERE id = ?1").bind(m.id).first();
    const g = goldCheck(after, await spend12(env, m.id), rules);
    if (g.changed && g.upgraded) {
      await env.DB.batch([
        env.DB.prepare("UPDATE members SET tier = 'gold', gold_from = ?2, gold_until = ?3, gold_uses_left = ?4 WHERE id = ?1").bind(m.id, g.gold_from, g.gold_until, g.gold_uses_left),
        env.DB.prepare("UPDATE visits SET upgraded = 1 WHERE id = ?1").bind(vid),
        auditStmt(env, { who: { kind: "system", name: "Gold check" }, action: "gold_up", member: m.id, visit: vid, branch: dev.branch }),
      ]);
      after = await env.DB.prepare("SELECT * FROM members WHERE id = ?1").bind(m.id).first();
    }
    await afterMemberChange(env, m.id, "visit");
    return json({ visit: { id: vid, receipt, subtotal: q.subtotal, take: q.take, off: q.discount, source: q.source, earned: q.pointsEarned, flagged: q.flagged, toPay: q.toPay, goldUp: !!(g.changed && g.upgraded) },
      member: await memberView(env, after, rules, { staff: true, history: false }) });
  }

  if (path === "undo" && POST) {
    const v = await env.DB.prepare("SELECT * FROM visits WHERE id = ?1").bind(String(b.visit || "")).first();
    if (!v || v.undone_at) throw new HttpError(404, "Nothing to undo.");
    if (v.branch !== dev.branch) throw new HttpError(403, "Undo it on a device at " + v.branch + ", or ask a manager.");
    if (Date.now() - Date.parse(v.created_at) > rules.undoMinutes * 60000) throw new HttpError(403, `Undo only works for ${rules.undoMinutes} minutes. A manager can fix it in Creator Studio.`);
    const at = nowIso(), back = v.koban_used - v.points_earned;
    try {
      await env.DB.batch([
        env.DB.prepare("UPDATE visits SET undone_at = ?2, undone_by = ?3 WHERE id = ?1 AND undone_at IS NULL").bind(v.id, at, st.name),
        env.DB.prepare(`UPDATE members SET points = points + ?2, welcome_left = welcome_left + ?3, gold_uses_left = gold_uses_left + ?4 WHERE id = ?1`).bind(v.member_id, back, v.welcome_used, v.gold_use),
        ...(v.upgraded ? [env.DB.prepare("UPDATE members SET tier = 'member', gold_from = NULL, gold_until = NULL, gold_uses_left = 0 WHERE id = ?1").bind(v.member_id)] : []),
        ...(back ? [ledgerStmt(env, { member: v.member_id, kind: "undo", points: back, welcome: v.welcome_used, visit: v.id, by: who, branch: v.branch, at, note: "Undone: receipt " + v.receipt })] : []),
        auditStmt(env, { who, action: "undo", member: v.member_id, visit: v.id, branch: v.branch, at, detail: { receipt: v.receipt } }),
      ]);
    } catch (e) {
      if (/CHECK/i.test(String(e.message))) throw new HttpError(409, "Can't undo — they've already used those " + rules.unit + ". A manager can fix it in Creator Studio.");
      throw e;
    }
    await afterMemberChange(env, v.member_id, "undo");
    return json({ ok: true, today: await deviceToday(env, dev, rules) });
  }

  if (path === "card-link" && POST) {
    const m = await loadMember(b.id);
    const token = randToken();
    await env.DB.batch([
      env.DB.prepare("UPDATE members SET card_hash = ?2 WHERE id = ?1").bind(m.id, await sha256hex(token)),
      auditStmt(env, { who, action: "card_reopened", member: m.id, branch: dev.branch }),
    ]);
    return json({ url: url.origin + "/#card=" + token });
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
