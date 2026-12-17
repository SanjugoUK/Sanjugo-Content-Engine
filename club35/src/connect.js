// Connections to other systems — OpenTable first; later Wallet passes, gift cards, the till.
// Nothing here runs until a connection is switched on in Creator Studio → Sanjugo Club → Settings → Connections AND its
// secrets are set. Each connection lives in src/connectors/<name>.js with the same shape:
//   id, name, secrets[], does[]     what it needs and what it does (shown in Creator Studio)
//   verify(request, env, raw)       is this webhook really from them?
//   parse(body, cfg)                their webhook → our plain events [{ eventId, kind: "booking", extId, status, place, at, party, guest }]
//   push(env, member, link)         send a member's latest state to them (run from the outbox, retried)
// Shared tables: `events` (every webhook once — no contact details kept), `links` (their guest id ↔ our member),
// `bookings` (reservations by member and day), `outbox` (member changes waiting to be sent).
import { HttpError, json, nowIso, uid, auditStmt } from "./db.js";
import { normEmail, normMobile, londonDay } from "./rules.js";
import { opentable } from "./connectors/opentable.js";

export const CONNECTORS = { opentable };

let cache = null, cacheAt = 0;
export async function getConnect(env) {
  if (cache && Date.now() - cacheAt < 30e3) return cache;
  const row = await env.DB.prepare("SELECT data FROM settings WHERE id = 'connect'").first();
  let saved = {}; try { saved = row ? JSON.parse(row.data) : {}; } catch (e) {}
  cache = Object.fromEntries(Object.keys(CONNECTORS).map((k) => [k, { enabled: false, places: {}, ...(saved[k] || {}) }]));
  cacheAt = Date.now();
  return cache;
}
const hasSecrets = (env, c) => c.secrets.every((k) => !!env[k]);
const isLive = (env, c, cfg) => !!(cfg && cfg.enabled && hasSecrets(env, c));

// For Creator Studio: what each connection needs and how it's doing.
export async function connectStatus(env, rules) {
  const cfg = await getConnect(env), base = String(env.PUBLIC_URL || "").replace(/\/+$/, "");
  const out = [];
  for (const c of Object.values(CONNECTORS)) {
    const [ev, ln, bk, ob] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS n, MAX(created_at) AS last FROM events WHERE source = ?1").bind(c.id).first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM links WHERE system = ?1").bind(c.id).first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM bookings WHERE system = ?1").bind(c.id).first(),
      env.DB.prepare("SELECT SUM(status = 'pending') AS pending, SUM(status = 'failed') AS failed FROM outbox WHERE system = ?1").bind(c.id).first(),
    ]);
    out.push({
      id: c.id, name: c.name, does: c.does, enabled: !!cfg[c.id].enabled, live: isLive(env, c, cfg[c.id]),
      missing: c.secrets.filter((k) => !env[k]), places: rules.branches.map((b) => ({ branch: b.name, id: (cfg[c.id].places || {})[b.name] || "" })),
      hook: base + "/api/hooks/" + c.id, events: ev.n || 0, lastEvent: ev.last || null, linked: ln.n || 0, bookings: bk.n || 0,
      pending: (ob && ob.pending) || 0, failed: (ob && ob.failed) || 0,
    });
  }
  return out;
}

export async function saveConnect(env, id, b, who, rules) {
  const c = CONNECTORS[id];
  if (!c) throw new HttpError(404, "Unknown connection.");
  const cfg = await getConnect(env);
  const places = {};
  for (const br of rules.branches) places[br.name] = String((b.places || {})[br.name] || "").trim().slice(0, 40);
  if (b.enabled && !hasSecrets(env, c)) throw new HttpError(400, `${c.name} can't be switched on until its keys are set (${c.secrets.join(", ")}).`);
  const next = { ...cfg, [id]: { enabled: !!b.enabled, places } };
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (id, data, updated_at, updated_by) VALUES ('connect', ?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by")
      .bind(JSON.stringify(next), nowIso(), who.name),
    auditStmt(env, { who, action: "connection_saved", detail: { id, enabled: !!b.enabled } }),
  ]);
  cache = null;
  return connectStatus(env, rules);
}

// Call after anything changes a member (visit, Koban, tier, details, close). Queues one send per live connection
// that can push; does nothing (one settings read) while nothing is connected, and never breaks the guest or staff flow.
export async function afterMemberChange(env, memberId, why) {
  try {
    const cfg = await getConnect(env);
    for (const c of Object.values(CONNECTORS)) {
      if (!c.push || !isLive(env, c, cfg[c.id])) continue;
      const linked = await env.DB.prepare("SELECT 1 FROM links WHERE member_id = ?1 AND system = ?2 LIMIT 1").bind(memberId, c.id).first();
      if (!linked) continue;
      await env.DB.prepare(`INSERT INTO outbox (id, system, member_id, why, status, tries, created_at)
        SELECT ?1, ?2, ?3, ?4, 'pending', 0, ?5 WHERE NOT EXISTS (SELECT 1 FROM outbox WHERE system = ?2 AND member_id = ?3 AND status = 'pending')`)
        .bind(uid("ob"), c.id, memberId, String(why || "").slice(0, 40), nowIso()).run();
    }
  } catch (e) { console.error("afterMemberChange", e); }
}

// Sends what's waiting (the cron in wrangler.toml runs this once switched on; Creator Studio has "Send now").
export async function runOutbox(env, limit = 25) {
  const cfg = await getConnect(env);
  const { results } = await env.DB.prepare("SELECT * FROM outbox WHERE status = 'pending' ORDER BY created_at LIMIT ?1").bind(limit).all();
  let sent = 0, failed = 0;
  for (const o of results || []) {
    const c = CONNECTORS[o.system];
    if (!c || !isLive(env, c, cfg[o.system])) continue;
    try {
      const m = await env.DB.prepare("SELECT * FROM members WHERE id = ?1").bind(o.member_id).first();
      const link = await env.DB.prepare("SELECT * FROM links WHERE member_id = ?1 AND system = ?2 ORDER BY created_at DESC LIMIT 1").bind(o.member_id, o.system).first();
      if (m && link) await c.push(env, m, link);
      await env.DB.prepare("UPDATE outbox SET status = 'sent', done_at = ?2, error = NULL WHERE id = ?1").bind(o.id, nowIso()).run();
      sent++;
    } catch (e) {
      const tries = (o.tries || 0) + 1;
      await env.DB.prepare("UPDATE outbox SET tries = ?2, status = ?3, error = ?4 WHERE id = ?1").bind(o.id, tries, tries >= 5 ? "failed" : "pending", String(e.message || e).slice(0, 300)).run();
      failed++;
    }
  }
  return { sent, failed };
}

// POST /api/hooks/<name> — webhooks in. 404 until that connection is live; each event is handled once.
export async function hookIn(request, env, name) {
  const c = CONNECTORS[name];
  const cfg = (await getConnect(env))[name];
  if (!c || !isLive(env, c, cfg)) return json({ error: "Not connected." }, 404);
  const raw = await request.text();
  if (raw.length > 200000) return json({ error: "Too big." }, 413);
  if (!(await c.verify(request, env, raw))) return json({ error: "Signature didn't match." }, 401);
  let body; try { body = JSON.parse(raw); } catch (e) { return json({ error: "Not JSON." }, 400); }
  const events = (c.parse(body, cfg) || []).slice(0, 50);
  let handled = 0;
  for (const ev of events) {
    const key = ev.eventId || [ev.extId, ev.status, ev.at, ev.party].join("|");
    // No names, emails or phone numbers are stored with the event — only what happened.
    const ins = await env.DB.prepare("INSERT OR IGNORE INTO events (id, source, ext_id, kind, body, status, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 'new', ?6)")
      .bind(uid("ev"), name, key.slice(0, 200), ev.kind, JSON.stringify({ extId: ev.extId, status: ev.status, place: ev.place, at: ev.at, party: ev.party }), nowIso()).run();
    if (!ins.meta || !ins.meta.changes) continue;
    try { await handleEvent(env, c, cfg, ev); handled++; }
    catch (e) { console.error("hook event", e); await env.DB.prepare("UPDATE events SET status = 'error' WHERE source = ?1 AND ext_id = ?2").bind(name, key.slice(0, 200)).run(); }
  }
  return json({ ok: true, handled });
}

async function handleEvent(env, c, cfg, ev) {
  if (ev.kind !== "booking") return;
  const branch = Object.entries(cfg.places || {}).find(([, id]) => id && id === ev.place);
  const member = await matchMember(env, c, ev.guest || {}, ev.place);
  const at = ev.at && !isNaN(Date.parse(ev.at)) ? new Date(ev.at).toISOString() : null;
  await env.DB.prepare(`INSERT INTO bookings (id, system, ext_id, member_id, guest_ext_id, place, branch, at, day, party, status, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
    ON CONFLICT(system, ext_id) DO UPDATE SET member_id = COALESCE(excluded.member_id, bookings.member_id), place = excluded.place, branch = excluded.branch,
      at = excluded.at, day = excluded.day, party = excluded.party, status = excluded.status, updated_at = excluded.updated_at`)
    .bind(uid("bk"), c.id, ev.extId, member ? member.id : null, (ev.guest && ev.guest.extId) || null, ev.place || null, branch ? branch[0] : null,
      at, at ? londonDay(at) : null, ev.party || null, ev.status || "booked", nowIso()).run();
}

// Their guest → our member: their guest id first (already linked), then email, then mobile. A match is linked for next time.
async function matchMember(env, c, g, place) {
  if (g.extId) {
    const l = await env.DB.prepare("SELECT m.* FROM links l JOIN members m ON m.id = l.member_id WHERE l.system = ?1 AND l.ext_id = ?2 AND m.status = 'active' LIMIT 1").bind(c.id, g.extId).first();
    if (l) return l;
  }
  const email = normEmail(g.email), mobile = normMobile(g.mobile);
  let m = null;
  if (email) m = await env.DB.prepare("SELECT * FROM members WHERE email = ?1 AND status = 'active'").bind(email).first();
  if (!m && mobile) m = await env.DB.prepare("SELECT * FROM members WHERE mobile = ?1 AND status = 'active'").bind(mobile).first();
  if (m && g.extId) {
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO links (id, member_id, system, place, ext_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").bind(uid("ln"), m.id, c.id, place || null, g.extId, nowIso()),
      auditStmt(env, { who: { kind: "system", name: c.name }, action: "linked", member: m.id, detail: { system: c.id, by: email && m.email === email ? "email" : "mobile" } }),
    ]);
  }
  return m;
}

// Today's booking for the staff page (any connected system), at this branch.
export async function bookingToday(env, memberId, branch) {
  const b = await env.DB.prepare(`SELECT system, at, party, status FROM bookings WHERE member_id = ?1 AND day = ?2 AND status NOT IN ('cancelled', 'no_show')
    AND (?3 IS NULL OR branch IS NULL OR branch = ?3) ORDER BY at LIMIT 1`).bind(memberId, londonDay(), branch || null).first();
  return b ? { system: (CONNECTORS[b.system] || {}).name || b.system, at: b.at, party: b.party, status: b.status } : null;
}
