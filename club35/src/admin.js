// Manager actions for Creator Studio → Sanjugo Club (called over the AdminApi service binding, never from the internet).
// opts: { method, query, body, who: { id, name, role } }. Creator Studio has already checked the sign-in;
// admins can change things, other signed-in roles can look.
import { normRules, DEFAULT_RULES, normMobile, normEmail, parseBirthday, showMobile, codeShow, londonDay, addMonths, normBonuses, bonusLabel } from "./rules.js";
import {
  HttpError, nowIso, uid, randToken, sha256hex, getRules, publicRules, branchByName, auditStmt, ledgerStmt, memberView, refreshGold, pinLookup, spend12, closeMember, cardLinkStmt } from "./db.js";
import { afterMemberChange, connectStatus, saveConnect, runOutbox } from "./connect.js";
import { recordVisit, undoVisit, cleanReceipt } from "./visit.js";
import { pence } from "./rules.js";

// Prize draws (Letter 1 §3, T&Cs §4): monthly Free Prize Draw (up to £200) and the annual Trip to Japan (up to £2,500).
const DRAW_PRIZE = { monthly: "Monthly Free Prize Draw (prize up to £200)", annual: "Annual Trip to Japan Draw (prize up to £2,500)" };
function randIndex(n) { // fair pick 0…n-1 from the Workers crypto source
  const lim = Math.floor(4294967296 / n) * n;
  let x;
  do { x = crypto.getRandomValues(new Uint32Array(1))[0]; } while (x >= lim);
  return x % n;
}
const monthName = (period) => period.length === 4 ? period : new Date(period + "-01T12:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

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
  const needAdmin = () => { if (!isAdmin) throw new HttpError(403, "Only admins can change Sanjugo Club."); };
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

  /* ---------- Overview: any period, with charts, compared with the period before ---------- */
  if (path === "overview" && !POST) {
    const RANGES = { today: 1, "7": 7, "30": 30, "90": 90, "365": 365, all: 0 };
    const range = Object.prototype.hasOwnProperty.call(RANGES, q.range) ? q.range : "30";
    const today = londonDay();
    const first = await DB.prepare("SELECT MIN(substr(joined_at, 1, 10)) AS d FROM members").first();
    const days = RANGES[range] || Math.max(1, Math.round((Date.parse(today) - Date.parse((first && first.d) || today)) / 864e5) + 1);
    const from = londonDay(Date.parse(today + "T12:00:00Z") - (days - 1) * 864e5);
    const prevFrom = londonDay(Date.parse(from + "T12:00:00Z") - days * 864e5), prevTo = londonDay(Date.parse(from + "T12:00:00Z") - 864e5);
    const one = (sql, ...a) => DB.prepare(sql).bind(...a).first();
    const all = async (sql, ...a) => (await DB.prepare(sql).bind(...a).all()).results || [];
    const VIS = `COUNT(*) AS visits, COUNT(DISTINCT member_id) AS guests, COALESCE(SUM(subtotal_p), 0) AS sales, COALESCE(SUM(points_earned), 0) AS earned,
      COALESCE(SUM(koban_used), 0) AS used, COALESCE(SUM(gold_use), 0) AS gold, COALESCE(SUM(CASE WHEN take = 'gold10' THEN discount_p END), 0) AS goldOff,
      COALESCE(SUM(discount_p), 0) AS off, COALESCE(SUM(flagged), 0) AS flagged, COALESCE(SUM(bonus_points), 0) AS bonus`;
    // London day of a join: joined_at is UTC, so shift by the hour the clocks are on (close enough for whole-day counts).
    const [cur, prev, jCur, jPrev, snap, gold, staffN, devN, repeat] = await Promise.all([
      one(`SELECT ${VIS} FROM visits WHERE undone_at IS NULL AND day >= ?1 AND day <= ?2`, from, today),
      range === "all" ? null : one(`SELECT ${VIS} FROM visits WHERE undone_at IS NULL AND day >= ?1 AND day <= ?2`, prevFrom, prevTo),
      one("SELECT COUNT(*) AS n, SUM(marketing) AS mkt FROM members WHERE substr(joined_at, 1, 10) >= ?1", from),
      range === "all" ? null : one("SELECT COUNT(*) AS n FROM members WHERE substr(joined_at, 1, 10) >= ?1 AND substr(joined_at, 1, 10) <= ?2", prevFrom, prevTo),
      one("SELECT COUNT(*) AS n, COALESCE(SUM(points), 0) AS owed, COALESCE(SUM(welcome_left), 0) AS welcome, SUM(marketing) AS mkt, SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) AS susp FROM members WHERE status <> 'closed'"),
      one("SELECT COUNT(*) AS n FROM members WHERE tier = 'gold' AND status = 'active' AND gold_until > ?1", nowIso()),
      one("SELECT COUNT(*) AS n FROM staff WHERE active = 1"),
      one("SELECT COUNT(*) AS n FROM devices WHERE revoked = 0 AND token_hash IS NOT NULL"),
      one("SELECT COUNT(*) AS n FROM (SELECT member_id FROM visits WHERE undone_at IS NULL AND day >= ?1 GROUP BY member_id HAVING COUNT(*) >= 2)", from),
    ]);
    // Chart buckets: hours for today, days up to 90 days, weeks up to a year, months beyond.
    const unit = range === "today" ? "hour" : days <= 92 ? "day" : days <= 400 ? "week" : "month";
    const bucketOf = (day) => {
      if (unit === "day") return day;
      if (unit === "month") return day.slice(0, 7);
      const t = Date.parse(day + "T12:00:00Z"), dow = (new Date(t).getUTCDay() + 6) % 7; // weeks start Monday
      return new Date(t - dow * 864e5).toISOString().slice(0, 10);
    };
    const buckets = [];
    if (unit === "hour") for (let h = 0; h < 24; h++) buckets.push(String(h).padStart(2, "0"));
    else for (let t = Date.parse(from + "T12:00:00Z"); t <= Date.parse(today + "T12:00:00Z"); t += 864e5) { const b = bucketOf(new Date(t).toISOString().slice(0, 10)); if (buckets[buckets.length - 1] !== b) buckets.push(b); }
    const series = Object.fromEntries(buckets.map((b) => [b, { at: b, joins: 0, visits: 0, sales: 0, earned: 0, used: 0, gold: 0 }]));
    const hourOf = (iso) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }).format(new Date(iso));
    if (unit === "hour") {
      for (const v of await all("SELECT created_at, subtotal_p, points_earned, koban_used, gold_use FROM visits WHERE undone_at IS NULL AND day = ?1", today)) {
        const r = series[hourOf(v.created_at)]; if (!r) continue; r.visits++; r.sales += v.subtotal_p; r.earned += v.points_earned; r.used += v.koban_used; r.gold += v.gold_use;
      }
      for (const m of await all("SELECT joined_at FROM members WHERE joined_at >= ?1", new Date(Date.now() - 864e5).toISOString())) {
        if (londonDay(m.joined_at) !== today) continue; const r = series[hourOf(m.joined_at)]; if (r) r.joins++;
      }
    } else {
      for (const v of await all(`SELECT day, COUNT(*) AS visits, SUM(subtotal_p) AS sales, SUM(points_earned) AS earned, SUM(koban_used) AS used, SUM(gold_use) AS gold
          FROM visits WHERE undone_at IS NULL AND day >= ?1 GROUP BY day`, from)) {
        const r = series[bucketOf(v.day)]; if (!r) continue; r.visits += v.visits; r.sales += v.sales || 0; r.earned += v.earned || 0; r.used += v.used || 0; r.gold += v.gold || 0;
      }
      for (const m of await all("SELECT substr(joined_at, 1, 10) AS day, COUNT(*) AS n FROM members WHERE substr(joined_at, 1, 10) >= ?1 GROUP BY day", from)) {
        const r = series[bucketOf(m.day)]; if (r) r.joins += m.n;
      }
    }
    const byBranchV = await all(`SELECT branch, ${VIS} FROM visits WHERE undone_at IS NULL AND day >= ?1 GROUP BY branch`, from);
    const byBranchJ = await all("SELECT branch, COUNT(*) AS n FROM members WHERE substr(joined_at, 1, 10) >= ?1 GROUP BY branch", from);
    const byStaff = await all(`SELECT COALESCE(staff_name, '—') AS staff, branch, COUNT(*) AS visits, COALESCE(SUM(subtotal_p), 0) AS sales, COALESCE(SUM(discount_p), 0) AS off,
      COALESCE(SUM(CASE WHEN take = 'koban' THEN 1 ELSE 0 END), 0) AS koban, COALESCE(SUM(gold_use), 0) AS gold, COALESCE(SUM(flagged), 0) AS flagged
      FROM visits WHERE undone_at IS NULL AND day >= ?1 GROUP BY staff_name, branch ORDER BY visits DESC LIMIT 30`, from);
    const undone = await one("SELECT COUNT(*) AS n FROM visits WHERE undone_at IS NOT NULL AND day >= ?1", from);
    const bonusRows = await all(`SELECT bonus_id, COUNT(*) AS visits, COUNT(DISTINCT member_id) AS guests, COALESCE(SUM(bonus_points), 0) AS points, COALESCE(SUM(subtotal_p), 0) AS sales
      FROM visits WHERE undone_at IS NULL AND bonus_points > 0 AND day >= ?1 GROUP BY bonus_id ORDER BY points DESC`, from);
    const takes = await all("SELECT take, COUNT(*) AS n, COALESCE(SUM(discount_p), 0) AS off FROM visits WHERE undone_at IS NULL AND day >= ?1 GROUP BY take", from);
    const sources = await all("SELECT COALESCE(source, '') AS source, COUNT(*) AS n FROM members WHERE substr(joined_at, 1, 10) >= ?1 GROUP BY source ORDER BY n DESC LIMIT 12", from);
    const flagged = await all(`SELECT v.id, v.created_at, v.branch, v.receipt, v.subtotal_p, v.take, v.discount_p, v.points_earned, v.staff_name, v.flagged, v.undone_at, m.code, m.first_name, m.last_name, m.id AS member_id
      FROM visits v LEFT JOIN members m ON m.id = v.member_id WHERE v.flagged = 1 AND v.undone_at IS NULL AND v.day >= ?1 ORDER BY v.created_at DESC LIMIT 20`, from);
    const nearGold = await all(`SELECT m.id, m.code, m.first_name, m.last_name, COALESCE(SUM(v.earn_base_p), 0) AS spend FROM members m JOIN visits v ON v.member_id = m.id AND v.undone_at IS NULL AND v.day >= ?1
      WHERE m.status = 'active' AND m.tier <> 'gold' GROUP BY m.id ORDER BY spend DESC LIMIT 5`, londonDay(Date.now() - 364 * 864e5));
    const jb = Object.fromEntries(byBranchJ.map((r) => [r.branch, r.n]));
    const pick = (r) => r ? { visits: r.visits || 0, guests: r.guests || 0, sales: r.sales || 0, earned: r.earned || 0, used: r.used || 0, gold: r.gold || 0, goldOff: r.goldOff || 0, off: r.off || 0, flagged: r.flagged || 0, bonus: r.bonus || 0 } : null;
    return {
      range, from, to: today, days, unit, unitName: rules.unit, open: rules.open, base: base(env), goldSpend: Math.round(rules.goldSpend * 100),
      now: { ...pick(cur), joins: jCur.n || 0, joinsMarketing: jCur.mkt || 0, repeat: repeat.n || 0, undone: undone.n || 0 },
      before: range === "all" ? null : { ...pick(prev), joins: jPrev.n || 0, from: prevFrom, to: prevTo },
      members: snap.n || 0, owed: snap.owed || 0, welcomeOwed: snap.welcome || 0, marketing: snap.mkt || 0, suspended: snap.susp || 0, gold: gold.n || 0, staff: staffN.n || 0, devices: devN.n || 0,
      series: buckets.map((b) => series[b]),
      branches: rules.branches.map((br) => { const r = byBranchV.find((x) => x.branch === br.name); return { branch: br.name, joins: jb[br.name] || 0, ...pick(r || {}) }; }),
      staffRows: byStaff, takes, sources, flagged: flagged.map(rowVisit),
      bonusRows: bonusRows.map((r) => { const x = rules.bonuses.find((o) => o.id === r.bonus_id); return { ...r, name: x ? x.name : "Removed bonus", label: x ? bonusLabel(x, rules.unit) : "" }; }),
      bonusNow: (rules.bonuses || []).filter((x) => x.on && x.from <= today && x.to >= today).map((x) => ({ id: x.id, name: x.name, label: bonusLabel(x, rules.unit), to: x.to })),
      nearGold: nearGold.map((m) => ({ id: m.id, code: codeShow(m.code), name: [m.first_name, m.last_name].filter(Boolean).join(" "), spend: m.spend })),
    };
  }
  /* ---------- Live activity: the newest things that happened (joins, visits, cards, staff, settings) ---------- */
  if (path === "activity" && !POST) {
    const { results } = await DB.prepare(`SELECT a.*, m.code, m.first_name, m.last_name, v.receipt, v.subtotal_p FROM audit a
      LEFT JOIN members m ON m.id = a.member_id LEFT JOIN visits v ON v.id = a.visit_id ORDER BY a.at DESC LIMIT ?1`).bind(Math.min(100, Math.max(5, +q.n || 40))).all();
    return { rows: (results || []).map(rowAudit), at: nowIso() };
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
    const { results: sessions } = await DB.prepare("SELECT id, how, by_name, device, created_at, last_seen_at, ended_at, end_reason FROM sessions WHERE member_id = ?1 ORDER BY created_at DESC LIMIT 50").bind(m.id).all();
    return {
      member: Object.assign(view, { email: m.email || "", mobile: showMobile(m.mobile), source: m.source, termsVersion: m.terms_version, termsAt: m.terms_at,
        goldFrom: m.gold_from, goldUntilRaw: m.gold_until, tierRaw: m.tier, lastLogin: m.last_login_at, note: m.note || "" }),
      visits: (visits || []).map((v) => ({ id: v.id, at: v.created_at, branch: v.branch, receipt: v.receipt, subtotal: v.subtotal_p, take: v.take, off: v.discount_p, earned: v.points_earned,
        staff: v.staff_name, flagged: !!v.flagged, undone: !!v.undone_at, undoneBy: v.undone_by, paper: v.source === "paper", day: v.day, bonusPoints: v.bonus_points || 0 })),
      ledger: (ledger || []).map((l) => ({ at: l.created_at, kind: l.kind, points: l.points, welcome: l.welcome, by: l.by_name, byKind: l.by_kind, note: l.note, branch: l.branch })),
      audit: (audit || []).map(rowAudit), draws: draws || [], links: links || [], bookings: bookings || [],
      logins: (sessions || []).map((x) => ({ id: x.id, how: x.how, by: x.by_name || "", device: x.device || "", at: x.created_at, seen: x.last_seen_at, ended: x.ended_at, why: x.end_reason || "" })), branches: rules.branches.map((x) => x.name), unit: rules.unit, step: rules.step,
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
      DB.prepare("UPDATE redeems SET cancelled_at = ?2 WHERE member_id = ?1 AND used_at IS NULL AND cancelled_at IS NULL").bind(m.id, nowIso()),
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
    const l = await cardLinkStmt(env, m.id, "admin_link", who.name || "Manager");
    await DB.batch([l.stmt, auditStmt(env, { who, action: "card_reopened", member: m.id })]);
    return { url: base(env) + "/#open=" + l.ticket };
  }
  // Logs the guest out on every phone (lost phone, or a shared one). They log in again with a code, or staff open the card.
  if (path === "member/logout-all" && POST) {
    needAdmin();
    const m = await getMember(b.id);
    const at = nowIso();
    const r = await DB.prepare("UPDATE sessions SET ended_at = ?2, end_reason = 'manager' WHERE member_id = ?1 AND ended_at IS NULL").bind(m.id, at).run();
    await auditStmt(env, { who, action: "logout_all", member: m.id, detail: { phones: (r.meta && r.meta.changes) || 0 } }).run();
    return { ok: true, phones: (r.meta && r.meta.changes) || 0 };
  }

  /* ---------- Connections (OpenTable later) — see src/connect.js ---------- */
  if (path === "connect" && !POST) return { connections: await connectStatus(env, rules) };
  if (path === "connect/save" && POST) { needAdmin(); return { connections: await saveConnect(env, String(b.id || ""), b, who, rules) }; }
  if (path === "connect/run" && POST) { needAdmin(); return { result: await runOutbox(env), connections: await connectStatus(env, rules) }; }

  /* ---------- Gold 10% tracker (Letter 1 §1.4) ---------- */
  if (path === "gold" && !POST) {
    const now = nowIso();
    // Gold years that have ended get their re-check now (£3,000+ in the last 12 months keeps Gold).
    const { results: ended } = await DB.prepare("SELECT * FROM members WHERE tier = 'gold' AND status = 'active' AND gold_until <= ?1 LIMIT 50").bind(now).all();
    for (const m of ended || []) await refreshGold(env, m, rules);
    const since = new Date(Date.now() - 365 * 864e5).toISOString();
    const { results: sp } = await DB.prepare("SELECT member_id, SUM(earn_base_p) AS s FROM visits WHERE undone_at IS NULL AND created_at >= ?1 GROUP BY member_id").bind(since).all();
    const spend = Object.fromEntries((sp || []).map((r) => [r.member_id, r.s || 0]));
    const { results: golds } = await DB.prepare("SELECT * FROM members WHERE tier = 'gold' AND status = 'active' AND gold_until > ?1 ORDER BY gold_until").bind(now).all();
    const { results: uses } = await DB.prepare(`SELECT v.id, v.member_id, v.created_at, v.branch, v.receipt, v.subtotal_p, v.discount_p, v.staff_name, v.booked, v.source, m.code, m.first_name, m.last_name
      FROM visits v JOIN members m ON m.id = v.member_id WHERE v.gold_use = 1 AND v.undone_at IS NULL ORDER BY v.created_at DESC LIMIT 200`).all();
    const soon = new Date(Date.now() + 30 * 864e5).toISOString(), goldP = Math.round(rules.goldSpend * 100);
    const { results: nearRows } = await DB.prepare(`SELECT m.*, s.s AS spend FROM members m JOIN (SELECT member_id, SUM(earn_base_p) AS s FROM visits WHERE undone_at IS NULL AND created_at >= ?1 GROUP BY member_id) s
      ON s.member_id = m.id WHERE m.status = 'active' AND NOT (m.tier = 'gold' AND m.gold_until > ?2) AND s.s >= ?3 ORDER BY s.s DESC LIMIT 20`).bind(since, now, Math.round(goldP / 2)).all();
    const usedSince = (m) => (uses || []).filter((u) => u.member_id === m.id && u.created_at >= m.gold_from);
    return {
      goldSpend: rules.goldSpend, goldUses: rules.goldUses, goldPercent: rules.goldPercent, goldNeedsBooking: rules.goldNeedsBooking,
      golds: (golds || []).map((m) => ({ id: m.id, code: codeShow(m.code), name: fullName(m), branch: m.branch, goldFrom: m.gold_from, goldUntil: m.gold_until,
        usesLeft: m.gold_uses_left, used: usedSince(m).length, lastUse: (usedSince(m)[0] || {}).created_at || null, spend12: spend[m.id] || 0,
        endsSoon: m.gold_until <= soon, keeps: (spend[m.id] || 0) >= goldP })),
      uses: (uses || []).map((u) => ({ id: u.id, memberId: u.member_id, at: u.created_at, branch: u.branch, receipt: u.receipt, subtotal: u.subtotal_p, off: u.discount_p,
        staff: u.staff_name || "", booked: !!u.booked, paper: u.source === "paper", code: codeShow(u.code), name: [u.first_name, u.last_name].filter(Boolean).join(" ") })),
      near: (nearRows || []).map((m) => ({ id: m.id, code: codeShow(m.code), name: fullName(m), branch: m.branch, spend12: m.spend || 0, toGo: Math.max(0, goldP - (m.spend || 0)) })),
      rechecked: (ended || []).length,
    };
  }

  /* ---------- Prize draws (T&Cs §4) ---------- */
  if (path === "draws" && !POST) {
    const t = nowIso(), month = londonDay(t).slice(0, 7), year = month.slice(0, 4);
    await DB.batch([["monthly-" + month, "monthly", month], ["annual-" + year, "annual", year]].map(([id, kind, period]) =>
      DB.prepare("INSERT OR IGNORE INTO draws (id, kind, period, status, prize, created_at) VALUES (?1, ?2, ?3, 'open', ?4, ?5)").bind(id, kind, period, DRAW_PRIZE[kind], t)));
    const { results } = await DB.prepare(`SELECT d.*, (SELECT COUNT(*) FROM draw_entries e LEFT JOIN members m ON m.id = e.member_id WHERE e.draw_id = d.id AND (e.member_id IS NULL OR m.status = 'active')) AS entries,
        (SELECT COUNT(*) FROM draw_entries e WHERE e.draw_id = d.id AND e.source = 'free') AS free
      FROM draws d ORDER BY d.period DESC, d.kind DESC LIMIT 40`).all();
    const out = [];
    for (const d of results || []) {
      let rec = {}; try { rec = d.record ? JSON.parse(d.record) : {}; } catch (e) {}
      const last = (rec.history || []).slice(-1)[0] || null;
      out.push({ id: d.id, kind: d.kind, period: d.period, label: (d.kind === "annual" ? "Trip to Japan " : "Monthly draw · ") + monthName(d.period), status: d.status,
        prize: d.prize || DRAW_PRIZE[d.kind], entries: d.entries, free: d.free, drawnAt: d.drawn_at, drawnBy: d.drawn_by, winner: last ? last.winner : null,
        contactedAt: rec.contactedAt || null, claimedAt: rec.claimedAt || null, history: rec.history || [],
        current: d.period === (d.kind === "annual" ? year : month) });
    }
    return { draws: out, isAdmin, today: londonDay(t) };
  }
  if (path === "draw" && !POST) {
    const d = await DB.prepare("SELECT * FROM draws WHERE id = ?1").bind(String(q.id || "")).first();
    if (!d) throw new HttpError(404, "Draw not found.");
    const { results } = await DB.prepare(`SELECT e.*, m.code, m.first_name, m.last_name, m.mobile AS m_mobile, m.email AS m_email, m.branch, m.status FROM draw_entries e
      LEFT JOIN members m ON m.id = e.member_id WHERE e.draw_id = ?1 AND (e.member_id IS NULL OR m.status = 'active') ORDER BY e.created_at`).bind(d.id).all();
    return { entries: (results || []).map((e) => ({ id: e.id, source: e.source, at: e.created_at, memberId: e.member_id, code: e.code ? codeShow(e.code) : "",
      name: e.member_id ? [e.first_name, e.last_name].filter(Boolean).join(" ") : e.name, mobile: showMobile(e.member_id ? e.m_mobile : e.mobile), email: (e.member_id ? e.m_email : e.email) || "", branch: e.branch || "" })) };
  }
  if (path.startsWith("draw/") && POST) {
    needAdmin();
    const d = await DB.prepare("SELECT * FROM draws WHERE id = ?1").bind(String(b.id || "")).first();
    if (!d) throw new HttpError(404, "Draw not found.");
    let rec = {}; try { rec = d.record ? JSON.parse(d.record) : {}; } catch (e) {}
    rec.history = rec.history || [];
    const at = nowIso(), label = (d.kind === "annual" ? "Trip to Japan " : "Monthly draw ") + monthName(d.period);

    if (path === "draw/free") { // no-purchase entry from the online form or club35@sanjugo.co.uk (one per person per draw)
      if (d.status !== "open") throw new HttpError(400, "This draw is closed — the winner has been picked.");
      const name = String(b.name || "").trim().replace(/\s+/g, " ").slice(0, 80);
      const mobile = normMobile(b.mobile), email = normEmail(b.email);
      if (name.length < 3 || !name.includes(" ")) throw new HttpError(400, "Type their full name.");
      if (!mobile) throw new HttpError(400, "Type a valid mobile number.");
      if (!email) throw new HttpError(400, "Type a valid email address.");
      if (!b.confirm) throw new HttpError(400, "Tick to confirm they said they're 18 or over and live in the UK.");
      const dup = await DB.prepare(`SELECT e.source, m.code FROM draw_entries e LEFT JOIN members m ON m.id = e.member_id WHERE e.draw_id = ?1
          AND ((e.member_id IS NULL AND (e.mobile = ?2 OR e.email = ?3)) OR (e.member_id IS NOT NULL AND m.status = 'active' AND (m.mobile = ?2 OR m.email = ?3)))`).bind(d.id, mobile, email).first();
      if (dup) throw new HttpError(409, dup.code ? `They're already in this draw as member ${codeShow(dup.code)}.` : "They already have a free entry in this draw (one per person).");
      const id = uid("de");
      await DB.batch([
        DB.prepare("INSERT INTO draw_entries (id, draw_id, member_id, name, mobile, email, source, created_at) VALUES (?1, ?2, NULL, ?3, ?4, ?5, 'free', ?6)").bind(id, d.id, name, mobile, email, at),
        auditStmt(env, { who, action: "draw_free", at, detail: { draw: label, name, via: String(b.via || "").slice(0, 40) } }),
      ]);
      return { ok: true };
    }
    if (path === "draw/free-remove") {
      const e = await DB.prepare("SELECT * FROM draw_entries WHERE id = ?1 AND draw_id = ?2 AND source = 'free'").bind(String(b.entry || ""), d.id).first();
      if (!e) throw new HttpError(404, "Entry not found.");
      if (d.status !== "open") throw new HttpError(400, "This draw is closed.");
      await DB.batch([DB.prepare("DELETE FROM draw_entries WHERE id = ?1").bind(e.id), auditStmt(env, { who, action: "draw_free_removed", at, detail: { draw: label, name: e.name } })]);
      return { ok: true };
    }
    if (path === "draw/pick" || path === "draw/redraw") {
      const redraw = path === "draw/redraw";
      if (!redraw && d.status !== "open") throw new HttpError(400, "A winner has already been picked. Use Redraw if they don't reply.");
      if (redraw) {
        if (!["drawn", "contacted"].includes(d.status)) throw new HttpError(400, "There's no winner to redraw.");
        const last = rec.history.slice(-1)[0];
        const lw = last && last.winner && last.winner.memberId ? await DB.prepare("SELECT status FROM members WHERE id = ?1").bind(last.winner.memberId).first() : null;
        const gone = last && last.winner && last.winner.memberId && (!lw || lw.status !== "active");
        const from = new Date(Date.parse(d.drawn_at) + 14 * 864e5);
        if (!gone && Date.now() < from.getTime()) throw new HttpError(400, `Redraw opens ${from.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" })} — 14 days after the draw, if the winner hasn't replied (T&Cs 4.4).`);
        if (String(b.reason || "").trim().length < 3) throw new HttpError(400, "Say why you're redrawing (for the record).");
      }
      const { results } = await DB.prepare(`SELECT e.*, m.code, m.first_name, m.last_name, m.mobile AS m_mobile, m.email AS m_email, m.branch FROM draw_entries e
        LEFT JOIN members m ON m.id = e.member_id WHERE e.draw_id = ?1 AND (e.member_id IS NULL OR m.status = 'active') ORDER BY e.id`).bind(d.id).all();
      const before = new Set(rec.history.map((h) => h.entryId));
      const pool = (results || []).filter((e) => !before.has(e.id));
      if (!pool.length) throw new HttpError(400, "No entries to pick from.");
      const i = randIndex(pool.length), e = pool[i];
      const winner = { entryId: e.id, memberId: e.member_id || null, code: e.code ? codeShow(e.code) : "", source: e.source, branch: e.branch || "",
        name: e.member_id ? [e.first_name, e.last_name].filter(Boolean).join(" ") : e.name, mobile: showMobile(e.member_id ? e.m_mobile : e.mobile), email: (e.member_id ? e.m_email : e.email) || "" };
      rec.history.push({ at, by: who.name, entries: pool.length, listHash: await sha256hex(pool.map((x) => x.id).join(",")), index: i, entryId: e.id, winner,
        ...(redraw ? { reason: String(b.reason).trim().slice(0, 200) } : {}) });
      delete rec.contactedAt;
      const prize = String(b.prize || d.prize || DRAW_PRIZE[d.kind]).trim().slice(0, 160);
      await DB.batch([
        DB.prepare("UPDATE draws SET status = 'drawn', prize = ?2, winner_entry_id = ?3, drawn_at = ?4, drawn_by = ?5, record = ?6 WHERE id = ?1").bind(d.id, prize, e.id, at, who.name, JSON.stringify(rec)),
        auditStmt(env, { who, action: redraw ? "draw_redrawn" : "draw_picked", member: e.member_id || null, at,
          detail: { draw: label, winner: winner.name, code: winner.code, entries: pool.length, ...(redraw ? { reason: String(b.reason).trim().slice(0, 200) } : {}) } }),
      ]);
      return { winner, entries: pool.length };
    }
    if (path === "draw/contacted" || path === "draw/claimed") {
      if (!["drawn", "contacted"].includes(d.status)) throw new HttpError(400, "Pick a winner first.");
      const claimed = path === "draw/claimed";
      rec[claimed ? "claimedAt" : "contactedAt"] = at;
      const last = rec.history.slice(-1)[0] || {};
      await DB.batch([
        DB.prepare("UPDATE draws SET status = ?2, record = ?3 WHERE id = ?1").bind(d.id, claimed ? "claimed" : "contacted", JSON.stringify(rec)),
        auditStmt(env, { who, action: claimed ? "draw_claimed" : "draw_contacted", member: (last.winner || {}).memberId || null, at, detail: { draw: label, winner: (last.winner || {}).name || "" } }),
      ]);
      return { ok: true };
    }
    throw new HttpError(404, "Unknown draw action.");
  }

  /* ---------- Visits added or undone by a manager ---------- */
  // From the paper backup log by each till (Letter 2 Phase 4): mobile / ID, net bill, receipt no., Staff PIN.
  if (path === "member/visit" && POST) {
    needAdmin();
    const m = await getMember(b.id);
    if (m.status !== "active") throw new HttpError(400, "This account isn't active.");
    const br = branchByName(rules, b.branch);
    if (!br) throw new HttpError(400, "Pick the branch.");
    const today = londonDay(), day = String(b.day || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) throw new HttpError(400, "Pick the day of the visit (today or before).");
    if (Date.parse(today) - Date.parse(day) > 31 * 864e5) throw new HttpError(400, "Paper-log visits can go back 31 days.");
    if (day < londonDay(m.joined_at)) throw new HttpError(400, "That's before they joined.");
    const pin = String(b.staffPin || "").trim();
    if (!/^\d{4}$/.test(pin)) throw new HttpError(400, "Type the 4-digit Staff PIN written on the paper log.");
    const look = await pinLookup(env, pin);
    const st = await DB.prepare("SELECT id, name FROM staff WHERE pin_lookup = ?1 ORDER BY active DESC, (branch = ?2) DESC LIMIT 1").bind(look, br.name).first();
    if (!st) throw new HttpError(400, "No staff member has PIN " + pin + ". Check the paper log.");
    const subtotal = pence(b.subtotal);
    if (!(subtotal > 0)) throw new HttpError(400, "Type the food and drink total (no service charge).");
    const r = await recordVisit(env, rules, { m, branch: br.name, receipt: cleanReceipt(b.receipt), subtotal, take: b.take || "none", amount: b.amount, booked: !!b.booked,
      staff: { id: st.id, name: st.name }, device: null, who, source: "paper", day, note: String(b.note || "").slice(0, 200) }, { dry: !!b.dry });
    const qq = r.q;
    const out = { staff: st.name, quote: { subtotal: qq.subtotal, off: qq.discount, take: qq.take, source: qq.source, earned: qq.pointsEarned, bonusPoints: qq.bonusPoints, bonusName: qq.bonusName, flagged: qq.flagged, toPay: qq.toPay } };
    if (b.dry) return out;
    await afterMemberChange(env, m.id, "visit");
    return Object.assign(out, { ok: true, goldUp: r.goldUp });
  }
  if (path === "visit/undo" && POST) {
    needAdmin();
    const v = await DB.prepare("SELECT * FROM visits WHERE id = ?1").bind(String(b.visit || "")).first();
    if (!v || v.undone_at) throw new HttpError(404, "Nothing to undo.");
    await undoVisit(env, rules, v, who);
    await afterMemberChange(env, v.member_id, "undo");
    return { ok: true };
  }

  /* ---------- Log ---------- */
  if (path === "log" && !POST) {
    const where = ["1 = 1"], args = [];
    const add = (sql, v) => { args.push(v); where.push(sql.replace("?", "?" + args.length)); };
    if (q.branch) add("a.branch = ?", String(q.branch));
    if (q.from) add("a.at >= ?", String(q.from));
    if (q.to) add("a.at < ?", String(q.to) + "T99");
    if (q.action) add("a.action = ?", String(q.action));
    const s = String(q.q || "").trim();
    let pinStaff = null;
    if (s) {
      const code = s.toUpperCase().replace(/[^A-Z0-9]/g, "");
      args.push("%" + s + "%", code, s.toUpperCase());
      const n = args.length;
      let byPin = "";
      if (/^\d{4}$/.test(s)) { // a Staff PIN (as written on the paper log): everything that person did
        const { results: ps } = await DB.prepare("SELECT id, name FROM staff WHERE pin_lookup = ?1").bind(await pinLookup(env, s)).all();
        if ((ps || []).length) {
          pinStaff = ps.map((x) => x.name);
          const first = args.length + 1;
          ps.forEach((x) => args.push(x.id));
          byPin = ` OR a.who_id IN (${ps.map((_, i) => "?" + (first + i)).join(", ")}) OR v.staff_id IN (${ps.map((_, i) => "?" + (first + i)).join(", ")})`;
        }
      }
      where.push(`(a.who_name LIKE ?${n - 2} OR m.code = ?${n - 1} OR v.receipt = ?${n} OR (m.first_name || ' ' || m.last_name) LIKE ?${n - 2}${byPin})`);
    }
    const { results } = await DB.prepare(`SELECT a.*, m.code, m.first_name, m.last_name, v.receipt, v.subtotal_p FROM audit a
      LEFT JOIN members m ON m.id = a.member_id LEFT JOIN visits v ON v.id = a.visit_id WHERE ${where.join(" AND ")} ORDER BY a.at DESC LIMIT 500`).bind(...args).all();
    return { rows: (results || []).map(rowAudit), pinStaff };
  }

  /* ---------- Staff & devices ---------- */
  if (path === "staff" && !POST) {
    needAdmin();
    const { results } = await DB.prepare("SELECT id, name, branch, role, active, created_at, last_used_at FROM staff ORDER BY active DESC, created_at DESC").all();
    const { results: devices } = await DB.prepare("SELECT id, name, branch, revoked, created_at, ready_at, last_used_at, setup_until, token_hash IS NOT NULL AS ready FROM devices ORDER BY revoked, branch, name").all();
    return { staff: results || [], devices: (devices || []).map((d) => ({ id: d.id, name: d.name, branch: d.branch, off: !!d.revoked, ready: !!d.ready && !d.revoked,
      waiting: !d.ready && !d.revoked && d.setup_until && d.setup_until > nowIso(), created: d.created_at, lastUsed: d.last_used_at })), staffUrl: base(env) + "/staff" };
  }
  if ((path === "staff/add" || path === "staff/reset") && POST) {
    needAdmin();
    let s = null;
    if (path === "staff/reset") { s = await DB.prepare("SELECT * FROM staff WHERE id = ?1").bind(String(b.id || "")).first(); if (!s) throw new HttpError(404, "That staff member isn't there any more — reload."); }
    const name = s ? s.name : String(b.name || "").trim().slice(0, 40);
    if (!name) throw new HttpError(400, "Type the staff member's name.");
    const br = s ? s.branch : (branchByName(rules, b.branch) || {}).name || null;
    // The manager types the PIN (4 numbers, not an easy one, not someone else's); left empty, one is made.
    const typed = String(b.pin == null ? "" : b.pin).trim();
    let pin = "", look = "";
    if (typed) {
      if (!/^\d{4}$/.test(typed)) throw new HttpError(400, "The PIN is 4 numbers.");
      if (WEAK_PINS.has(typed)) throw new HttpError(400, typed + " is too easy to guess — pick another 4 numbers.");
      look = await pinLookup(env, typed);
      const hit = await DB.prepare("SELECT id FROM staff WHERE pin_lookup = ?1 AND active = 1").bind(look).first();
      if (hit && (!s || hit.id !== s.id)) throw new HttpError(409, "Someone else already has that PIN — pick another 4 numbers.");
      pin = typed;
    }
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
      auditStmt(env, { who, action: s ? "staff_pin_reset" : "staff_added", branch: br, detail: { staff: name, pin: typed ? "chosen" : "made" } }),
    ]);
    return { id, name, branch: br, pin };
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
    const short = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0"), shortUntil = new Date(Date.now() + 3600e3).toISOString();
    await DB.batch([
      DB.prepare("DELETE FROM device_codes WHERE device_id = ?1 OR until < ?2").bind(id, nowIso()),
      DB.prepare("INSERT OR REPLACE INTO device_codes (hash, device_id, until) VALUES (?1, ?2, ?3)").bind(await sha256hex("dc:" + short), id, shortUntil),
      d ? DB.prepare("UPDATE devices SET setup_hash = ?2, setup_until = ?3, token_hash = NULL, revoked = 0, ready_at = NULL WHERE id = ?1").bind(id, await sha256hex(code), until)
        : DB.prepare("INSERT INTO devices (id, name, branch, setup_hash, setup_until, created_at, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)").bind(id, name, br.name, await sha256hex(code), until, nowIso(), who.name),
      auditStmt(env, { who, action: d ? "device_relinked" : "device_added", branch: br.name, detail: { device: name } }),
    ]);
    return { id, link: base(env) + "/staff#setup=" + code, code: short, codeUntil: shortUntil, staffUrl: base(env) + "/staff" };
  }
  if (path === "devices/off" && POST) {
    needAdmin();
    const d = await DB.prepare("SELECT * FROM devices WHERE id = ?1").bind(String(b.id || "")).first();
    if (!d) throw new HttpError(404, "Not found.");
    await DB.batch([DB.prepare("UPDATE devices SET revoked = 1, token_hash = NULL, setup_hash = NULL WHERE id = ?1").bind(d.id), DB.prepare("DELETE FROM device_codes WHERE device_id = ?1").bind(d.id), auditStmt(env, { who, action: "device_off", branch: d.branch, detail: { device: d.name } })]);
    return { ok: true };
  }

  /* ---------- Settings & links ---------- */
  if (path === "settings" && !POST) return { rules: publicRules(rules), defaults: publicRules(normRules(DEFAULT_RULES)), base: base(env), isAdmin };
  if (path === "settings/save" && POST) {
    needAdmin();
    const next = normRules(Object.assign({}, rules, b.rules || {}, { bonuses: rules.bonuses })); // bonuses are saved on their own (bonus/save)
    const changed = Object.keys(next).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(rules[k]));
    await DB.batch([
      DB.prepare("INSERT INTO settings (id, data, updated_at, updated_by) VALUES ('rules', ?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET data = ?1, updated_at = ?2, updated_by = ?3")
        .bind(JSON.stringify(next), nowIso(), who.name),
      auditStmt(env, { who, action: "settings", detail: { changed: Object.fromEntries(changed.filter((k) => k !== "terms" && k !== "privacy").map((k) => [k, next[k]])), text: changed.filter((k) => k === "terms" || k === "privacy") } }),
    ]);
    return { rules: publicRules(next) };
  }
  /* ---------- Bonus Koban for campaigns (Valentine's double Koban…) ---------- */
  if (path === "bonuses" && !POST) {
    const { results } = await DB.prepare(`SELECT bonus_id, COUNT(*) AS visits, COALESCE(SUM(bonus_points), 0) AS points, COUNT(DISTINCT member_id) AS guests, MAX(day) AS last
      FROM visits WHERE bonus_points > 0 AND undone_at IS NULL GROUP BY bonus_id`).all();
    return { bonuses: rules.bonuses.map((x) => ({ ...x, label: bonusLabel(x, rules.unit) })), stats: Object.fromEntries((results || []).map((r) => [r.bonus_id, r])),
      today: londonDay(), branches: rules.branches.map((x) => x.name), unit: rules.unit, rate: rules.rate, goldRate: rules.goldRate, isAdmin };
  }
  if (path === "bonus/save" && POST) {
    needAdmin();
    const x = Object.assign({}, b.bonus || {});
    if (!x.id) x.id = uid("bn");
    if (!String(x.name || "").trim()) throw new HttpError(400, "Give the bonus a name, e.g. Valentine's Day.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(x.from || ""))) throw new HttpError(400, "Pick the first day.");
    if (!x.to) x.to = x.from;
    if (String(x.to) < String(x.from)) throw new HttpError(400, "The last day is before the first day.");
    const clean = normBonuses([x], rules.branches.map((br) => br.name))[0];
    if (!clean) throw new HttpError(400, "Check the bonus — something in it isn't right.");
    const list = rules.bonuses.filter((o) => o.id !== clean.id);
    const was = rules.bonuses.find((o) => o.id === clean.id);
    if (!was && list.length >= 60) throw new HttpError(400, "That's 60 bonuses — delete some old ones first.");
    const pos = was ? rules.bonuses.findIndex((o) => o.id === clean.id) : list.length;
    list.splice(pos, 0, clean);
    const next = normRules(Object.assign({}, rules, { bonuses: list }));
    await DB.batch([
      DB.prepare("INSERT INTO settings (id, data, updated_at, updated_by) VALUES ('rules', ?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET data = ?1, updated_at = ?2, updated_by = ?3")
        .bind(JSON.stringify(next), nowIso(), who.name),
      auditStmt(env, { who, action: was ? "bonus_changed" : "bonus_added", detail: { bonus: clean.name, what: bonusLabel(clean, rules.unit), from: clean.from, to: clean.to, on: clean.on } }),
    ]);
    return { bonus: { ...clean, label: bonusLabel(clean, rules.unit) } };
  }
  if (path === "bonus/delete" && POST) {
    needAdmin();
    const was = rules.bonuses.find((o) => o.id === String(b.id || ""));
    if (!was) throw new HttpError(404, "That bonus isn't there any more — reload.");
    const next = normRules(Object.assign({}, rules, { bonuses: rules.bonuses.filter((o) => o.id !== was.id) }));
    await DB.batch([
      DB.prepare("UPDATE settings SET data = ?1, updated_at = ?2, updated_by = ?3 WHERE id = 'rules'").bind(JSON.stringify(next), nowIso(), who.name),
      auditStmt(env, { who, action: "bonus_deleted", detail: { bonus: was.name, what: bonusLabel(was, rules.unit), from: was.from, to: was.to } }),
    ]);
    return { ok: true };
  }
  if (path === "links" && !POST) {
    return { base: base(env), staff: base(env) + "/staff", join: rules.branches.map((br) => ({ branch: br.name, letter: br.letter, url: base(env) + "/join?b=" + encodeURIComponent(br.name) + "&src=table-" + br.letter.toLowerCase() })) };
  }
  throw new HttpError(404, "Unknown Sanjugo Club request: " + path);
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
