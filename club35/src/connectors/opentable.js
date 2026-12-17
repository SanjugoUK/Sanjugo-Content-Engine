// OpenTable — ready to plug in, NOT connected yet. Nothing in this file runs until it is switched on.
//
// To connect (once OpenTable gives Sanjugo partner API access):
//   1. Ask OpenTable for: an API client id + secret, a webhook signing secret, and the restaurant id (RID) of each branch.
//   2. In club35/:  npx wrangler secret put OPENTABLE_CLIENT_ID   (and OPENTABLE_CLIENT_SECRET, OPENTABLE_WEBHOOK_SECRET)
//   3. Creator Studio → Club 35 → Settings → Connections → OpenTable: type each branch's RID and switch it on.
//   4. Give OpenTable the webhook link shown there: <PUBLIC_URL>/api/hooks/opentable
//   5. Check parse() against OpenTable's real webhook examples (field names marked "confirm") and fill in push() with
//      their guest API. Those two functions are the only OpenTable-specific code; everything else is shared (connect.js).
//
// What it does once on:
//   - Every reservation (booked / seated / finished / cancelled / no-show) is matched to a member — by OpenTable guest id,
//     then email, then mobile — and saved in `bookings`. The staff page then shows "Booked on OpenTable 19:30 · 4" and
//     ticks "booked in advance" for Gold 10% by itself.
//   - Member changes (tier, Koban) wait in `outbox` and are sent to the guest's OpenTable profile, so hosts see
//     "Club 35 Gold" when the guest books.
import { hmacHex } from "../db.js";

const STATUS = {
  booked: "booked", confirmed: "booked", created: "booked", pending: "booked", updated: "booked", reservation_created: "booked", reservation_updated: "booked",
  seated: "seated", arrived: "seated", partially_seated: "seated",
  done: "done", finished: "done", completed: "done", paid: "done",
  cancelled: "cancelled", canceled: "cancelled", reservation_cancelled: "cancelled", reservation_canceled: "cancelled",
  no_show: "no_show", noshow: "no_show",
};
const str = (v) => (v == null ? "" : String(v)).trim();

function sameHex(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export const opentable = {
  id: "opentable",
  name: "OpenTable",
  secrets: ["OPENTABLE_CLIENT_ID", "OPENTABLE_CLIENT_SECRET", "OPENTABLE_WEBHOOK_SECRET"],
  does: [
    "Matches each OpenTable booking to a Club 35 member (guest id, then email, then mobile).",
    "Staff page shows the booking and ticks “booked in advance” for Gold 10% by itself.",
    "Sends tier and Koban to the guest's OpenTable profile, so hosts see “Club 35 Gold”.",
  ],

  // Is this webhook really from OpenTable? confirm: the header name and format OpenTable signs with.
  async verify(request, env, raw) {
    const sig = str(request.headers.get("X-OpenTable-Signature") || request.headers.get("X-Signature")).replace(/^sha256=/i, "").toLowerCase();
    if (!sig || !env.OPENTABLE_WEBHOOK_SECRET) return false;
    return sameHex(sig, await hmacHex(env.OPENTABLE_WEBHOOK_SECRET, raw));
  },

  // OpenTable's webhook → our plain events. confirm: field names against OpenTable's examples.
  parse(body) {
    const list = Array.isArray(body) ? body : Array.isArray(body && body.events) ? body.events : [body];
    return list.map((e) => {
      const r = (e && (e.reservation || e.data)) || e || {};
      const g = r.guest || (e && e.guest) || {};
      return {
        eventId: str(e && (e.id || e.event_id)),
        kind: "booking",
        extId: str(r.confirmation_number || r.reservation_id || r.id),
        status: STATUS[str(r.status || (e && e.type)).toLowerCase()] || "booked",
        place: str(r.rid || (e && e.rid) || r.restaurant_id),
        at: str(r.date_time || r.scheduled_time || r.time) || null,
        party: Number(r.party_size || r.covers) || null,
        guest: { extId: str(g.id || g.guest_id), first: str(g.first_name), last: str(g.last_name), email: str(g.email), mobile: str(g.phone || g.phone_number) },
      };
    }).filter((x) => x.extId);
  },

  // What the guest's OpenTable profile should say about Club 35 (ready for push()).
  profile(m) {
    const gold = m.tier === "gold" && m.gold_until && new Date(m.gold_until) > new Date();
    return {
      tags: ["Club 35", ...(gold ? ["Club 35 Gold"] : [])],
      note: `Club 35 ${m.code ? m.code.slice(0, 1) + " " + m.code.slice(1) : ""} · ${gold ? "Gold" : "Member"} · ${m.points} Koban`,
    };
  },

  // Send a member's latest Club 35 state to their OpenTable guest profile. confirm: OpenTable's guest API
  // (OAuth client-credentials token with OPENTABLE_CLIENT_ID / _SECRET, then update the guest's tags / notes).
  async push(env, m, link) {
    void env; void m; void link;
    throw new Error("Sending to OpenTable isn't built yet — fill in push() in club35/src/connectors/opentable.js with OpenTable's guest API.");
  },
};
