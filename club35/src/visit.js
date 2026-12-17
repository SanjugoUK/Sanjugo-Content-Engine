// Recording and undoing a visit. Used by the staff page (/api/staff/visit, /undo) and by managers in Creator Studio
// (Sanjugo Club → member → "Add visit from paper log", and undo after the staff page's 15 minutes).
import { quoteVisit, goldCheck, londonDay } from "./rules.js";
import { HttpError, nowIso, uid, auditStmt, ledgerStmt, drawEntryStmts, spend12 } from "./db.js";

const showCode = (c) => (c ? c.slice(0, 1) + " " + c.slice(1) : "a member");
const timeOf = (iso) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function cleanReceipt(r) {
  const receipt = String(r || "").trim().toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z0-9\-\/.#]{1,30}$/.test(receipt)) throw new HttpError(400, "Type the receipt number from the till.", "receipt");
  return receipt;
}

// v: { m, branch, receipt, subtotal (pence), take, amount, booked, staff: {id, name}, device: {id, name} | null, who,
//      source: "staff" | "paper", day: London day of the visit (paper log), note }
// dry: only work out the bill (for the manager's preview), write nothing.
export async function recordVisit(env, rules, v, { dry = false } = {}) {
  const { m, branch, receipt } = v;
  const at = nowIso();
  const day = v.day || londonDay(at);
  // For a visit from the paper log, the rules (welcome unlock, Gold, bonus days) are those of the day it happened.
  const ruleNow = day === londonDay(at) ? at : day + "T12:00:00.000Z";
  const used = await env.DB.prepare("SELECT v.created_at, v.staff_name, m.code FROM visits v LEFT JOIN members m ON m.id = v.member_id WHERE v.branch = ?1 AND v.receipt = ?2 AND v.undone_at IS NULL")
    .bind(branch, receipt).first();
  if (used) throw new HttpError(409, `Receipt ${receipt} is already on Sanjugo Club (${showCode(used.code)}, ${timeOf(used.created_at)}${used.staff_name ? " by " + used.staff_name : ""}). One account per bill.`, "duplicate");
  const q = quoteVisit(m, rules, { subtotal: v.subtotal, take: v.take || "none", amount: Math.round(+v.amount || 0), booked: !!v.booked, branch, now: ruleNow });
  if (!q.ok) throw new HttpError(400, q.error, q.code);
  if (dry) return { q };

  const vid = uid("v"), who = v.who, paper = v.source === "paper";
  const stmts = [
    env.DB.prepare(`INSERT INTO visits (id, member_id, branch, receipt, subtotal_p, take, discount_p, koban_used, welcome_used, gold_use, booked, earn_base_p, rate, points_earned, flagged,
        staff_id, staff_name, device_id, source, day, created_at, bonus_id, bonus_points) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23)`)
      .bind(vid, m.id, branch, receipt, q.subtotal, q.take, q.discount, q.kobanUsed, q.welcomeUsed, q.goldUse, v.booked && q.goldUse ? 1 : 0, q.earnBase, q.rate, q.pointsEarned, q.flagged ? 1 : 0,
        v.staff ? v.staff.id : null, v.staff ? v.staff.name : null, v.device ? v.device.id : null, paper ? "paper" : "staff", day, at, q.bonusId, q.bonusPoints),
    env.DB.prepare(`UPDATE members SET points = points - ?2 + ?3, welcome_left = welcome_left - ?4, gold_uses_left = gold_uses_left - ?5,
        last_visit_at = CASE WHEN last_visit_at IS NULL OR last_visit_at < ?6 THEN ?6 ELSE last_visit_at END,
        last_earn_at = CASE WHEN ?3 > 0 THEN ?6 ELSE last_earn_at END WHERE id = ?1 AND status = 'active'`).bind(m.id, q.kobanUsed, q.pointsEarned, q.welcomeUsed, q.goldUse, at),
  ];
  const tag = paper ? " (paper log, " + day + ")" : "";
  if (q.kobanUsed) stmts.push(ledgerStmt(env, { member: m.id, kind: "use", points: -q.kobanUsed, welcome: -q.welcomeUsed, visit: vid, by: who, branch, at,
    note: (q.source === "welcome" ? "Welcome " : "") + rules.unit + " used: £" + (q.kobanUsed / 100).toFixed(2) + " off" + tag }));
  if (q.basePoints) stmts.push(ledgerStmt(env, { member: m.id, kind: "earn", points: q.basePoints, visit: vid, by: who, branch, at, note: "Visit" + tag }));
  if (q.bonusPoints) stmts.push(ledgerStmt(env, { member: m.id, kind: "earn", points: q.bonusPoints, visit: vid, by: who, branch, at, note: "Bonus: " + q.bonusName }));
  stmts.push(auditStmt(env, { who, action: paper ? "visit_paper" : "visit", member: m.id, visit: vid, branch, at,
    detail: { receipt, subtotal: q.subtotal, take: q.take, off: q.discount, earned: q.pointsEarned, flagged: q.flagged,
      ...(v.device ? { device: v.device.name } : {}), ...(paper ? { day, staff: v.staff ? v.staff.name : "", note: v.note || "" } : {}),
      ...(q.bonusPoints ? { bonus: q.bonusName, bonusPoints: q.bonusPoints } : {}) } }));
  // Prize draws: the month (and year) of the visit, while that draw is still open.
  stmts.push(...drawEntryStmts(env, m.id, "visit", ruleNow));
  try { await env.DB.batch(stmts); }
  catch (e) {
    if (/UNIQUE/i.test(String(e.message))) throw new HttpError(409, `Receipt ${receipt} is already on Sanjugo Club. One account per bill.`, "duplicate");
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
      auditStmt(env, { who: { kind: "system", name: "Gold check" }, action: "gold_up", member: m.id, visit: vid, branch }),
    ]);
    after = await env.DB.prepare("SELECT * FROM members WHERE id = ?1").bind(m.id).first();
  }
  return { vid, q, receipt, goldUp: !!(g.changed && g.upgraded), after };
}

// Undo a visit: Koban, welcome and Gold use go back; a Gold upgrade from this visit is reversed;
// the prize-draw entry it made is taken out again (while that draw is open) unless another visit that month/year earned one.
export async function undoVisit(env, rules, v, who) {
  const at = nowIso(), back = v.koban_used - v.points_earned;
  const entryAt = v.source === "paper" && v.day ? v.day + "T12:00:00.000Z" : v.created_at;
  const month = londonDay(entryAt).slice(0, 7), year = month.slice(0, 4);
  const dropEntry = (drawId, prefix) => env.DB.prepare(`DELETE FROM draw_entries WHERE draw_id = ?1 AND member_id = ?2 AND source = 'visit'
      AND draw_id IN (SELECT id FROM draws WHERE status = 'open')
      AND NOT EXISTS (SELECT 1 FROM visits WHERE member_id = ?2 AND id <> ?3 AND undone_at IS NULL AND substr(day, 1, ?4) = ?5)`)
    .bind(drawId, v.member_id, v.id, prefix.length, prefix);
  try {
    await env.DB.batch([
      env.DB.prepare("UPDATE visits SET undone_at = ?2, undone_by = ?3 WHERE id = ?1 AND undone_at IS NULL").bind(v.id, at, who.name),
      env.DB.prepare(`UPDATE members SET points = points + ?2, welcome_left = welcome_left + ?3, gold_uses_left = gold_uses_left + ?4 WHERE id = ?1`).bind(v.member_id, back, v.welcome_used, v.gold_use),
      ...(v.upgraded ? [env.DB.prepare("UPDATE members SET tier = 'member', gold_from = NULL, gold_until = NULL, gold_uses_left = 0 WHERE id = ?1").bind(v.member_id)] : []),
      ...(back ? [ledgerStmt(env, { member: v.member_id, kind: "undo", points: back, welcome: v.welcome_used, visit: v.id, by: who, branch: v.branch, at, note: "Undone: receipt " + v.receipt })] : []),
      dropEntry("monthly-" + month, month), dropEntry("annual-" + year, year),
      auditStmt(env, { who, action: "undo", member: v.member_id, visit: v.id, branch: v.branch, at, detail: { receipt: v.receipt } }),
    ]);
  } catch (e) {
    if (/CHECK/i.test(String(e.message))) throw new HttpError(409, "Can't undo — they've already used those " + rules.unit + ". Use Adjust " + rules.unit + " on their profile instead.");
    throw e;
  }
}
