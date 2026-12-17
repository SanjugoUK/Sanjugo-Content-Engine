// Manager actions for Creator Studio → Club 35 (called over the AdminApi service binding, never from the internet).
// opts: { method, query, body, who: { id, name, role } }. Creator Studio has already checked the sign-in;
// admins can change things, other signed-in roles can look.
import { normRules, DEFAULT_RULES, normMobile, normEmail, parseBirthday, showMobile, codeShow, londonDay, addMonths } from "./rules.js";
import {
  HttpError, nowIso, uid, randToken, sha256hex, getRules, publicRules, branchByName, auditStmt, ledgerStmt, memberView, refreshGold, pinLookup, spend12, closeMember,
} from "./db.js";
import { afterMemberChange, connectStatus, saveConnect, runOutbox } from "./connect.js";

const WEAK_PINS = new Set(["0000", "1111", "2222", "3333", "4444", "5555", "6666", "7777", "8888", "9999", "1234", "4321", "1212", "2580", "0852"]);
const fullName = (m) => [m.first_name, m.last_name].filter(Boolean).join(" ");
const base = (env) => String(env.PUBLIC_URL || "").replace(/\/+$/, "");

// Member-changing actions: afterMemberChange queues a send to connected systems (OpenTable later). Nothing while unconnected.
const MEMBER_CHANGES = new Set(["member/adjust", "member/update", "member/suspend", "member/restore", "member/close", "member/gold"]);
export async function adminRoute(env, path, opts) {
  const out = await adminRouteInner(env, path, opts);
  if (MEMBER_CHANGES.has(path) && (opts.method || "GET") === "POST" && opts.body && opts.body.id) await afterMemberChange(env, String(opts.body.id), path.slice(7));
  return out;
}

async function adminRouteInner(env, path, opts) {
  const POST = (opts.method || "GET") === "POST";
  const q = opts.query || {};
  const b = opts.body || {};
  const w = opts.who || {};
  const who = { kind: "admin", id: w.id || null, name: String(w.name || "Manager").slice(0, 60) };
  const isAdmin = w.role === "admin";
  const needAdmin = () => { if (!isAdmin) throw new HttpError(403, "Only admins can change Club 35."); };
  const rules = await getRules(env);
  const DB = env.DB;
  const getMember = async (id) => {
    const m = await DB.prepare("SELECT * FROM members WHERE id = ?1").bind(String(id || "")).first();
    if (!m) throw new HttpError(404, "Member not found.");
    return m;
  };

  /* ---------- Today ---------- */
  if (path === "today" && !POST) {
    const today = londonDay(), d7 = londonDay(Date.now() - 6 * 864e5), d30 = londonDay(Date.now() - 29 * 864e5);
    const one = (sql, ...a) => DB.prepare(sql).bind(...a).first();
    const [mem, joins, vis, gold, staffN, devN] = await Promise.all([
      one("SELECT COUNT(*) AS n, COALESCE(SUM(points), 0) AS owed, SUM(marketing) AS mkt, SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) AS susp FROM members WHERE status <> 'closed'"),
      one("SELECT SUM(CASE WHEN substr(joined_at, 1, 10) >= ?1 THEN 1 ELSE 0 END) AS d7, SUM(CASE WHEN substr(joined_at, 1, 10) >= ?2 THEN 1 ELSE 0 END) AS d30 FROM members", d7, d30),
      one(`SELECT SUM(CASE WHEN day = ?1 THEN 1 ELSE 0 END) AS vToday, SUM(CASE WHEN day >= ?2 THEN 1 ELSE 0 END) AS v7, COUNT(*) AS v30,
          COALESCE(SUM(CASE WHEN day = ?1 THEN points_earned END), 0) AS eToday, COALESCE(SUM(points_earned), 0) AS e30,
          COALESCE(SUM(CASE WHEN day = ?1 THEN koban_used END), 0) AS uToday, COALESCE(SUM(koban_used), 0) AS u30,
          COALESCE(SUM(gold_use), 0) AS g30, COALESCE(SUM(subtotal_p), 0) AS s30, SUM(flagged) AS f30
          FROM visits WHERE undone_at IS NULL AND day >= ?3`, today, d7, d30),
      one("SELECT COUNT(*) AS n FROM members WHERE tier = 'gold' AND status = 'active' AND gold_until > ?1", nowIso()),
      one("SELECT COUNT(*) AS n FROM staff WHERE active = 1"),
      one("SELECT COUNT(*) AS n FROM devices WHERE revoked = 0 AND token_hash IS NOT NULL"),
    ]);
    const joinsToday = await one("SELECT COUNT(*) AS n FROM members WHERE joined_at >= ?1", new Date(Date.now() - 864e5).toISOString());
    const { results: branches } = await DB.prepare(`SELECT branch, COUNT(*) AS visits, COALESCE(SUM(points_earned), 0) AS earned, COALESCE(SUM(koban_used), 0) AS used,
      COALESCE(SUM(subtotal_p), 0) AS sales FROM visits WHERE undone_at IS NULL AND day >= ?1 GROUP BY branch`).bind(d30).all();
    const { results: joinsBy } = await DB.prepare("SELECT branch, COUNT(*) AS n FROM members WHERE substr(joined_at, 1, 10) >= ?1 GROUP BY branch").bind(d30).all();
    const { results: flagged } = await DB.prepare(`SELECT v.id, v.created_at, v.branch, v.receipt, v.subtotal_p, v.staff_name, m.code, m.first_name, m.last_name, m.id AS member_id
      FROM visits v LEFT JOIN members m ON m.id = v.member_id WHERE v.flagged = 1 AND v.undone_at IS NULL ORDER BY v.created_at DESC LIMIT 20`).all();
    const { results: recent } = await DB.prepare(`SELECT v.id, v.created_at, v.branch, v.receipt, v.subtotal_p, v.take, v.discount_p, v.points_earned, v.staff_name, v.flagged, v.undone_at,
      m.code, m.first_name, m.last_name, m.id AS member_id FROM visits v LEFT JOIN members m ON m.id = v.member_id ORDER BY v.created_at DESC LIMIT 15`).all();
    const jb = Object.fromEntries((joinsBy || []).map((r) => [r.branch, r.n]));
    return {
      members: mem.n || 0, owed: mem.owed || 0, marketing: mem.mkt || 0, suspended: mem.susp || 0, gold: gold.n || 0,
      joins24h: joinsToday.n || 0, joins7: joins.d7 || 0, joins30: joins.d30 || 0,
      visitsToday: vis.vToday || 0, visits7: vis.v7 || 0, visits30: vis.v30 || 0,
      earnedToday: vis.eToday || 0, earned30: vis.e30 || 0, usedToday: vis.uToday || 0, used30: vis.u30 || 0,
      gold30: vis.g30 || 0, sales30: vis.s30 || 0, flagged30: vis.f30 || 0, staff: staffN.n || 0, devices: devN.n || 0,
      branches: rules.branches.map((br) => { const r = (branches || []).find((x) => x.branch === br.name) || {}; return { branch: br.name, visits: r.visits || 0, earned: r.earned || 0, used: r.used || 0, sales: r.sales || 0, joins: jb[br.name] || 0 }; }),
      flagged: (flagged || []).map(rowVisit), recent: (recent || []).map(rowVisit),
      unit: rules.unit, open: rules.open, base: base(env),
    };
  }

  /* ---------- Members ---------- */
  if (path === "members" && !POST) {
    const s = String(q.q || "").trim().slice(0, 60);
    const status = q.status === "suspended" ? "suspended" : q.status === "gold" ? "gold" : "";
    const digits = s.replace(/\D/g, "");
    const code = s.toUpperCase().replace(/[^A-Z0-9]/g, "");
    let where = "status <> 'closed'", args = [];
    if (status === "suspended") where += " AND status = 'suspended'";
    if (status === "gold") where += " AND tier = 'gold'";
    if (s) {
      args = ["%" + s + "%", code];
      where += " AND (first_name LIKE ?1 OR last_name LIKE ?1 OR (first_name || ' ' || last_name) LIKE ?1 OR email LIKE ?1 OR code = ?2" + (digits.length >= 3 ? " OR mobile LIKE ?3" : "") + ")";
      if (digits.length >= 3) args.push("%" + digits.replace(/^0/, "") + "%");
    }
    const { results } = await DB.prepare(`SELECT * FROM members WHERE ${where} ORDER BY joined_at DESC LIMIT 200`).bind(...args).all();
    const t = await DB.prepare("SELECT COUNT(*) AS n FROM members WHERE status <> 'closed'").first();
    return { total: t.n || 0, members: (results || []).map((m) => ({ id: m.id, code: m.code, codeShow: codeShow(m.code), name: fullName(m), mobile: showMobile(m.mobile), email: m.email || "",
      branch: m.branch, tier: m.tier === "gold" && m.gold_until > nowIso() ? "gold" : "member", points: m.points, welcomeLeft: m.welcome_left, status: m.status,
      joined: m.joined_at, lastVisit: m.last_visit_at, marketing: !!m.marketing })) };
  }

  if (path === "member" && !POST) {
    let m = await getMember(q.id);
    if (m.status === "active") m = await refreshGold(env, m, rules);
    const view = await memberView(env, m, rules, { staff: true });
    const { results: visits } = await DB.prepare("SELECT * FROM visits WHERE member_id = ?1 ORDER BY created_at DESC LIMIT 60").bind(m.id).all();
    const { results: ledger } = await DB.prepare("SELECT * FROM ledger WHERE member_id = ?1 ORDER BY created_at DESC LIMIT 80").bind(m.id).all();
    const { results: audit } = await DB.prepare("SELECT * FROM audit WHERE member_id = ?1 ORDER BY at DESC LIMIT 80").bind(m.id).all();
    const { results: draws } = await DB.prepare("SELECT draw_id, source, created_at FROM draw_entries WHERE member_id = ?1 ORDER BY created_at DESC").bind(m.id).all();
    const { results: links } = await DB.prepare("SELECT system, place, ext_id, created_at FROM links WHERE member_id = ?1").bind(m.id).all();
    const { results: bookings } = await DB.prepare("SELECT system, branch, at, party, status FROM bookings WHERE member_id = ?1 ORDER BY at DESC LIMIT 20").bind(m.id).all();
    return {
      member: Object.assign(view, { email: m.email || "", mobile: showMobile(m.mobile), source: m.source, termsVersion: m.terms_version, termsAt: m.terms_at,
        goldFrom: m.gold_from, goldUntilRaw: m.gold_until, tierRaw: m.tier, lastLogin: m.last_login_at, note: m.note || "" }),
      visits: (visits || []).map((v) => ({ id: v.id, at: v.created_at, branch: v.branch, receipt: v.receipt, subtotal: v.subtotal_p, take: v.take, off: v.discount_p, earned: v.points_earned,
        staff: v.staff_name, flagged: !!v.flagged, undone: !!v.undone_at, undoneBy: v.undone_by })),
      ledger: (ledger || []).map((l) => ({ at: l.created_at, kind: l.kind, points: l.points, welcome: l.welcome, by: l.by_name, byKind: l.by_kind, note: l.note, branch: l.branch })),
      audit: (audit || []).map(rowAudit), draws: draws || [], links: links || [], bookings: bookings || [],
    };
  }

  if (path === "member/adjust" && POST) {
    needAdmin();
    const m = await getMember(b.id);
    if (m.status !== "active") throw new HttpError(400, "Only active members can be adjusted.");
    const pts = Math.round(+b.points || 0);
    const reason = String(b.reason || "").trim().slice(0, 200);
    if (!pts || Math.abs(pts) > 100000) throw new HttpError(400, "Type how many " + rules.unit + " to add (or take off with a minus).");
    if (!reason) throw new HttpError(400, "Add a reason — it goes in the log.");
    if (m.points + pts < m.welcome_left && pts < 0) throw new HttpError(400, `They only have ${m.points - m.welcome_left} earned ${rules.unit} to take off.`);
    await DB.batch([
      DB.prepare("UPDATE members SET points = points + ?2 WHERE id = ?1").bind(m.id, pts),
      ledgerStmt(env, { member: m.id, kind: "adjust", points: pts, by: who, note: reason }),
      auditStmt(env, { who, action: "adjust", member: m.id, detail: { points: pts, reason } }),
    ]);
    return { ok: true };
  }

  if (path === "member/update" && POST) {
    needAdmin();
    const m = await getMember(b.id);
    if (m.status === "closed") throw new HttpError(400, "This account is closed.");
    const first = String(b.firstName || "").trim().slice(0, 40), last = String(b.lastName || "").trim().slice(0, 40);
    const mobile = normMobile(b.mobile), email = normEmail(b.email);
    if (!first || !last) throw new HttpError(400, "First and last name are needed.");
    if (!mobile) throw new HttpError(400, "Check the mobile number.");
    if (!email) throw new HttpError(400, "Check the email address.");
    let bd = null;
    if (String(b.birthday || "").trim()) { bd = parseBirthday(b.birthday); if (!bd) throw new HttpError(400, "Birthday as day / month, like 14 / 03."); }
    const dup = await DB.prepare("SELECT code FROM members WHERE id <> ?1 AND status <> 'closed' AND (mobile = ?2 OR email = ?3) LIMIT 1").bind(m.id, mobile, email).first();
    if (dup) throw new HttpError(409, "That mobile or email is already on member " + codeShow(dup.code) + ".");
    const bdChanged = (bd ? bd.day + "/" + bd.month : "") !== (m.birth_month ? m.birth_day + "/" + m.birth_month : "");
    await DB.batch([
      DB.prepare(`UPDATE members SET first_name = ?2, last_name = ?3, mobile = ?4, email = ?5, birth_day = ?6, birth_month = ?7,
        birth_saved_at = CASE WHEN ?8 THEN ?9 ELSE birth_saved_at END, marketing = ?10, marketing_at = CASE WHEN marketing <> ?10 THEN ?9 ELSE marketing_at END, note = ?11 WHERE id = ?1`)
        .bind(m.id, first, last, mobile, email, bd ? bd.day : null, bd ? bd.month : null, bdChanged ? 1 : 0, nowIso(), b.marketing ? 1 : 0, String(b.note || "").slice(0, 500) || null),
      auditStmt(env, { who, action: "details_changed", member: m.id }),
    ]);
    return { ok: true };
  }

  if (path === "member/suspend" && POST) {
    needAdmin();
    const m = await getMember(b.id);
    if (m.status !== "active") throw new HttpError(400, "Not an active member.");
    const reason = String(b.reason || "").trim().slice(0, 200);
    if (!reason) throw new HttpError(400, "Add a reason — it goes in the log.");
    await DB.batch([
      ...(m.points ? [ledgerStmt(env, { member: m.id, kind: "wipe", points: -m.points, welcome: -m.welcome_left, by: who, note: "Suspended: " + reason })] : []),
      DB.prepare("UPDATE members SET status = 'suspended', points = 0, welcome_left = 0, tier = 'member', gold_from = NULL, gold_until = NULL, gold_uses_left = 0 WHERE id = ?1").bind(m.id),
      DB.prepare("DELETE FROM draw_entries WHERE member_id = ?1").bind(m.id),
      auditStmt(env, { who, action: "suspended", member: m.id, detail: { reason, wiped: m.points } }),
    ]);
    return { ok: true };
  }
  if (path === "member/restore" && POST) {
    needAdmin();
    const m = await getMember(b.id);
    if (m.status !== "suspended") throw new HttpError(400, "Not suspended.");
    await DB.batch([DB.prepare("UPDATE members SET status = 'active' WHERE id = ?1").bind(m.id), auditStmt(env, { who, action: "restored", member: m.id })]);
    return { ok: true };
  }
  if (path === "member/close" && POST) {
    needAdmin();
    const m = await getMember(b.id);
    if (m.status === "closed") throw new HttpError(400, "Already closed.");
    await closeMember(env, m, who, String(b.reason || "Deleted by a manager").slice(0, 200));
    return { ok: true };
  }
  if (path === "member/gold" && POST) {
    needAdmin();
    const m = await getMember(b.id);
    if (m.status !== "active") throw new HttpError(400, "Not an active member.");
    const at = nowIso();
    if (b.on) await DB.batch([
      DB.prepare("UPDATE members SET tier = 'gold', gold_from = ?2, gold_until = ?3, gold_uses_left = ?4 WHERE id = ?1").bind(m.id, at, addMonths(at, rules.goldMonths), rules.goldUses),
      auditStmt(env, { who, action: "gold_on", member: m.id, detail: { reason: String(b.reason || "Set by a manager").slice(0, 200) } }),
    ]);
    else await DB.batch([
      DB.prepare("UPDATE members SET tier = 'member', gold_from = NULL, gold_until = NULL, gold_uses_left = 0 WHERE id = ?1").bind(m.id),
      auditStmt(env, { who, action: "gold_off", member: m.id }),
    ]);
    return { ok: true };
  }
  if (path === "member/card-link" && POST) {
    needAdmin();
    const m = await getMember(b.id);
    if (m.status !== "active") throw new HttpError(400, "Not an active member.");
    const token = randToken();
    await DB.batch([DB.prepare("UPDATE members SET card_hash = ?2 WHERE id = ?1").bind(m.id, await sha256hex(token)), auditStmt(env, { who, action: "card_reopened", member: m.id })]);
    return { url: base(env) + "/#card=" + token };
  }

  /* ---------- Connections (OpenTable later) — see src/connect.js ---------- */
  if (path === "connect" && !POST) return { connections: await connectStatus(env, rules) };
  if (path === "connect/save" && POST) { needAdmin(); return { connections: await saveConnect(env, String(b.id || ""), b, who, rules) }; }
  if (path === "connect/run" && POST) { needAdmin(); return { result: await runOutbox(env), connections: await connectStatus(env, rules) }; }

  /* ---------- Log ---------- */
  if (path === "log" && !POST) {
    const where = ["1 = 1"], args = [];
    const add = (sql, v) => { args.push(v); where.push(sql.replace("?", "?" + args.length)); };
    if (q.branch) add("a.branch = ?", String(q.branch));
    if (q.from) add("a.at >= ?", String(q.from));
    if (q.to) add("a.at < ?", String(q.to) + "T99");
    if (q.action) add("a.action = ?", String(q.action));
    const s = String(q.q || "").trim();
    if (s) {
      const code = s.toUpperCase().replace(/[^A-Z0-9]/g, "");
      args.push("%" + s + "%", code, s.toUpperCase());
      const n = args.length;
      where.push(`(a.who_name LIKE ?${n - 2} OR m.code = ?${n - 1} OR v.receipt = ?${n} OR (m.first_name || ' ' || m.last_name) LIKE ?${n - 2})`);
    }
    const { results } = await DB.prepare(`SELECT a.*, m.code, m.first_name, m.last_name, v.receipt, v.subtotal_p FROM audit a
      LEFT JOIN members m ON m.id = a.member_id LEFT JOIN visits v ON v.id = a.visit_id WHERE ${where.join(" AND ")} ORDER BY a.at DESC LIMIT 500`).bind(...args).all();
    return { rows: (results || []).map(rowAudit) };
  }

  /* ---------- Staff & devices ---------- */
  if (path === "staff" && !POST) {
    needAdmin();
    const { results } = await DB.prepare("SELECT id, name, branch, role, active, created_at, last_used_at FROM staff ORDER BY active DESC, name").all();
    const { results: devices } = await DB.prepare("SELECT id, name, branch, revoked, created_at, ready_at, last_used_at, setup_until, token_hash IS NOT NULL AS ready FROM devices ORDER BY revoked, branch, name").all();
    return { staff: results || [], devices: (devices || []).map((d) => ({ id: d.id, name: d.name, branch: d.branch, off: !!d.revoked, ready: !!d.ready && !d.revoked,
      waiting: !d.ready && !d.revoked && d.setup_until && d.setup_until > nowIso(), created: d.created_at, lastUsed: d.last_used_at })), staffUrl: base(env) + "/staff" };
  }
  if ((path === "staff/add" || path === "staff/reset") && POST) {
    needAdmin();
    let s = null;
    if (path === "staff/reset") s = await DB.prepare("SELECT * FROM staff WHERE id = ?1").bind(String(b.id || "")).first();
    const name = s ? s.name : String(b.name || "").trim().slice(0, 40);
    if (!name) throw new HttpError(400, "Type the staff member's name.");
    const br = s ? s.branch : (branchByName(rules, b.branch) || {}).name || null;
    let pin = "", look = "";
    for (let i = 0; i < 40 && !pin; i++) {
      const p = String(crypto.getRandomValues(new Uint32Array(1))[0] % 10000).padStart(4, "0");
      if (WEAK_PINS.has(p)) continue;
      const l = await pinLookup(env, p);
      const hit = await DB.prepare("SELECT 1 FROM staff WHERE pin_lookup = ?1 AND active = 1").bind(l).first();
      if (!hit) { pin = p; look = l; }
    }
    if (!pin) throw new HttpError(500, "Couldn't make a PIN — try again.");
    const id = s ? s.id : uid("st");
    await DB.batch([
      s ? DB.prepare("UPDATE staff SET pin_lookup = ?2, active = 1 WHERE id = ?1").bind(id, look)
        : DB.prepare("INSERT INTO staff (id, name, branch, role, pin_lookup, active, created_at, created_by) VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7)")
          .bind(id, name, br, b.role === "manager" ? "manager" : "staff", look, nowIso(), who.name),
      auditStmt(env, { who, action: s ? "staff_pin_reset" : "staff_added", branch: br, detail: { staff: name } }),
    ]);
    return { id, name, pin };
  }
  if (path === "staff/off" && POST) {
    needAdmin();
    const s = await DB.prepare("SELECT * FROM staff WHERE id = ?1").bind(String(b.id || "")).first();
    if (!s) throw new HttpError(404, "Not found.");
    await DB.batch([DB.prepare("UPDATE staff SET active = 0, pin_lookup = NULL WHERE id = ?1").bind(s.id), auditStmt(env, { who, action: "staff_off", branch: s.branch, detail: { staff: s.name } })]);
    return { ok: true };
  }
  if ((path === "devices/add" || path === "devices/link") && POST) {
    needAdmin();
    let d = null;
    if (path === "devices/link") { d = await DB.prepare("SELECT * FROM devices WHERE id = ?1").bind(String(b.id || "")).first(); if (!d) throw new HttpError(404, "Not found."); }
    const name = d ? d.name : String(b.name || "").trim().slice(0, 40);
    const br = d ? branchByName(rules, d.branch) : branchByName(rules, b.branch);
    if (!name) throw new HttpError(400, "Name the device, e.g. Host stand iPad.");
    if (!br) throw new HttpError(400, "Choose the branch.");
    const code = randToken(), id = d ? d.id : uid("dv"), until = new Date(Date.now() + 7 * 864e5).toISOString();
    await DB.batch([
      d ? DB.prepare("UPDATE devices SET setup_hash = ?2, setup_until = ?3, token_hash = NULL, revoked = 0, ready_at = NULL WHERE id = ?1").bind(id, await sha256hex(code), until)
        : DB.prepare("INSERT INTO devices (id, name, branch, setup_hash, setup_until, created_at, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)").bind(id, name, br.name, await sha256hex(code), until, nowIso(), who.name),
      auditStmt(env, { who, action: d ? "device_relinked" : "device_added", branch: br.name, detail: { device: name } }),
    ]);
    return { id, link: base(env) + "/staff#setup=" + code };
  }
  if (path === "devices/off" && POST) {
    needAdmin();
    const d = await DB.prepare("SELECT * FROM devices WHERE id = ?1").bind(String(b.id || "")).first();
    if (!d) throw new HttpError(404, "Not found.");
    await DB.batch([DB.prepare("UPDATE devices SET revoked = 1, token_hash = NULL, setup_hash = NULL WHERE id = ?1").bind(d.id), auditStmt(env, { who, action: "device_off", branch: d.branch, detail: { device: d.name } })]);
    return { ok: true };
  }

  /* ---------- Settings & links ---------- */
  if (path === "settings" && !POST) return { rules: publicRules(rules), defaults: publicRules(normRules(DEFAULT_RULES)), base: base(env), isAdmin };
  if (path === "settings/save" && POST) {
    needAdmin();
    const next = normRules(Object.assign({}, rules, b.rules || {}));
    const changed = Object.keys(next).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(rules[k]));
    await DB.batch([
      DB.prepare("INSERT INTO settings (id, data, updated_at, updated_by) VALUES ('rules', ?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET data = ?1, updated_at = ?2, updated_by = ?3")
        .bind(JSON.stringify(next), nowIso(), who.name),
      auditStmt(env, { who, action: "settings", detail: { changed: Object.fromEntries(changed.filter((k) => k !== "terms" && k !== "privacy").map((k) => [k, next[k]])), text: changed.filter((k) => k === "terms" || k === "privacy") } }),
    ]);
    return { rules: publicRules(next) };
  }
  if (path === "links" && !POST) {
    return { base: base(env), staff: base(env) + "/staff", join: rules.branches.map((br) => ({ branch: br.name, letter: br.letter, url: base(env) + "/join?b=" + encodeURIComponent(br.name) + "&src=table-" + br.letter.toLowerCase() })) };
  }
  throw new HttpError(404, "Unknown Club 35 request: " + path);
}

function rowVisit(v) {
  return { id: v.id, at: v.created_at, branch: v.branch, receipt: v.receipt, subtotal: v.subtotal_p, take: v.take, off: v.discount_p, earned: v.points_earned, staff: v.staff_name,
    flagged: !!v.flagged, undone: !!v.undone_at, memberId: v.member_id, code: v.code ? codeShow(v.code) : "", name: [v.first_name, v.last_name].filter(Boolean).join(" ") };
}
function rowAudit(a) {
  let d = null;
  try { d = a.detail ? JSON.parse(a.detail) : null; } catch (e) {}
  return { id: a.id, at: a.at, whoKind: a.who_kind, who: a.who_name || "", action: a.action, memberId: a.member_id, code: a.code ? codeShow(a.code) : "",
    name: [a.first_name, a.last_name].filter(Boolean).join(" "), receipt: a.receipt || (d && d.receipt) || "", branch: a.branch || "", detail: d };
}
