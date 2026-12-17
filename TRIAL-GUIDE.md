# Trial guide: Creator Studio changes, 17 Dec 2026

Everything below is built and tested on this Mac. **Nothing is live yet.** It goes live only when you say "publish".

You can try it now in the local copy (the browser pane, `http://localhost:8788`). The Insights charts there use a copy of the real live numbers.

---

## 1. Sidebar, tidied (built yesterday, waiting to publish)

| Group | What's in it |
|---|---|
| (top) | Home, Team Chat |
| **Make** | Create · Calendar · Approvals · Workspace (the 4 tiles) |
| **Content** | Content Library, **Results** (Posts and Analytics tabs; the old "Published" and "Analytics" pages) |
| **Guests** | Engagement, Campaigns, Club 35 (Google Reviews for the reviews-only role) |
| (bottom) | Settings, with tabs **You · Team · Content · Connections** |

- "Loyalty v1" is off the menu. A link to it is at the bottom of **Club 35 → Settings**, until Club 35 launches.
- The campaign name list moved from Settings to **Campaigns → Campaign list**.

**Try:**
1. Click every menu item.
2. In **Results**, switch between **Posts** and **Analytics**.
3. Open each tab in **Settings**.
4. Sign in as Alex (reviews role): Alex should only see Home, Team Chat, Google Reviews and Settings.

---

## 2. Engagement → Insights: growth over time

**How often it checks now**

| | Before | Now |
|---|---|---|
| Competitors | every 3 days | **every 2 days**, 7–9am |
| Google Maps | Mondays only | **every 2 days**, 8–10am |
| Stories | when each story ends | unchanged (Instagram sends them automatically) |

**History is kept for good.** Nothing in these tables is ever deleted. This is what's already saved from the live app:

| What | Saved since | Records |
|---|---|---|
| Competitor checks | 24 Nov | 20 (10 each for @sticksnsushi.uk and @okarestaurant) |
| Google Maps daily numbers | 25 Sep (Google gave 60 days back on the first check) | 2,400 |
| Story stats | 24 Nov | 25 stories |
| Google review totals | 3 Dec | 1 a day per branch. Before, only 120 days were kept; now about 5 years are kept. |

**What you'll see**

- **Stories:** a "Growth over time" chart with the average reach and replies per story, week by week. Below it is a month-by-month table (stories, average reach, total reach, replies, exits, and the change from the month before), plus a **CSV** button.
- **Google Maps:** a "Month by month" card at the top.
  - Pick what to show: Views / All actions / Directions / Calls / Website / Menu.
  - Pick **Per day (average)** or **Month total**. A part month is marked with \*, so compare those using the per-day average.
  - The chart has one line per branch plus "All branches". The table includes the change from the month before.
  - **Google reviews gained** since 3 Dec, per branch.
  - **Monthly CSV** and **Daily CSV** buttons.
  - **Load older history** (admins only): asks Google once for up to 18 months back, so you can see the past year straight away.
- **Competitors:**
  - **Our own account (@sanjugo_restaurant) is now checked too**, so our growth sits next to theirs. It's labelled "Sanjugo (us)" and can't be removed.
  - The "Growth over time" chart can show Follower growth %, Followers, Average likes per post, or Posts in 30 days, over 30 days / 90 days / 1 year / All.
  - The table shows followers now, the change, %, growth per 30 days and average likes, plus a **CSV** button.
  - From now on, each check also saves the average likes and comments and the posts per month. Those lines start filling in from the next check.

**Try:**
1. Engagement → Insights → **Google Maps**. Switch between the metric chips and the Per day / Month total chips.
2. Click **Load older history** once. After about 2 minutes, the chart should reach back about a year (live only).
3. **Competitors:** click **Check now**. "Sanjugo (us)" should appear with followers within a minute (live only).
4. Download each CSV and open it in Excel or Numbers.

Early numbers from the real data: average Google views per day fell from Oct to Dec at all 3 branches (Oct 8.1K a day across all branches, Dec so far 5.1K). Sticks'n'Sushi UK grew +1.1% in followers since 24 Nov; OKA went down 0.4%.

---

## 3. Engagement → Comments: quick date filters

- There's a new row under the status chips: **Any time · Today · Yesterday · Last 7 days · Last 30 days**.
- Each chip shows how many comments it holds, for the status you've picked.
- Days follow London time.

**Try:**
1. Pick **All** at the top, then **Today**, then **Yesterday**.
2. The numbers on the chips should match the cards shown.

---

## 4. Club 35 → Connections: ready for OpenTable

This is **not connected**. It's built so that connecting OpenTable later means adding keys and filling in two small functions. Nothing changes for guests or staff.

**What it will do once on:**

1. **Bookings in.** Each OpenTable booking is matched to a member: by their OpenTable guest id, then email, then mobile.
2. **Staff page.** It shows **"Booked on OpenTable 19:30 · 4"** on the guest's card. For Gold 10%, it ticks "booked in advance" by itself.
3. **Member changes out.** Tier and Koban changes wait in a queue (retried up to 5 times) and are sent to the guest's OpenTable profile. Hosts then see "Club 35 Gold" when the guest books.

**The 4 steps to connect** (shown on the Connections tab):

1. Get partner API keys from OpenTable. They are saved on the server, never pasted into chat or Creator Studio.
2. Type each branch's OpenTable restaurant ID.
3. Give OpenTable the webhook link shown on the tab.
4. Switch it on.

**Tested locally with dummy keys, then removed:**

- A fake booking with the wrong signature was refused.
- A correctly signed booking was matched to a test member by email (different capitals, phone typed differently) and was handled only once when sent twice.
- The staff page showed "Booked on OpenTable 19:30 · 4".
- A £40 visit queued a send to OpenTable. The send fails on purpose, because the OpenTable part isn't written until we have their documentation.
- The member's profile in Creator Studio showed the booking and the link.

**For the developer:**

- `club35/src/connect.js` is the shared part.
- `club35/src/connectors/opentable.js` is the only OpenTable-specific code: `parse()` turns their webhook into our booking, and `push()` sends a member to their guest profile.
- A 10-minute sending timer is written in `club35/wrangler.toml`, commented out until it's switched on.
- When a guest leaves Club 35, their links to other systems are deleted too.

**Try:**
1. Club 35 → **Connections**. It should say "Ready to plug in", with the 4 steps.
2. Type a test ID in a branch box, then Save and clear it again.

---

## What wasn't touched

Keywords, Links and ManyChat; DMs; Campaigns (apart from the campaign name list moving there with the sidebar change); POS.

## Make.com usage

- **Competitors:** 3 accounts × about 6 operations × about 15 checks a month = about 270 operations a month (was about 120).
- **Google Maps:** about 15 checks a month instead of about 4.

That is still small next to the monthly allowance.

## Publishing: two steps, in this order

1. **Club 35 app** (`wrangler deploy` in `club35/`). This adds the Connections layer and the booking badge. New empty tables (`bookings`, `outbox`) are created by themselves; no member data changes.
2. **Creator Studio** (git push → auto-deploys in about 1 minute). This adds the sidebar, Insights charts, comment filters and the Connections tab.

After publishing, on live:

1. Insights → Google Maps → **Load older history**.
2. Competitors → **Check now**.

Rollback: the previous versions are kept (`git revert`, and Cloudflare keeps the last Club 35 version).
