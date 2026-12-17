# Trial guide: Creator Studio changes, 17 Dec 2026

Sections 1–4 went live on 17 Dec (Creator Studio 5159c70, Club 35 8cd8d0cd). **Section 5 (Club 35 fixes from your trial) is built and tested on this Mac, not live yet.** It goes live only when you say "publish".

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

- Loyalty v1 is gone completely (see section 5).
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

## 5. Club 35 fixes from your trial (built 17 Dec, not live yet)

**Staff page: taking Koban off**
- The **Koban** button can always be tapped now. When nothing can come off, it says why, in words staff can repeat to the guest:
  - "Their £5.00 welcome Koban can be used from their next visit (from tomorrow)." (welcome is locked on the joining day; that's the agreed rule)
  - "They've earned 40 Koban (£0.40). Koban come off in £1 steps, so from 100."
- To test Koban on the same day someone joins: Settings → switch on **Welcome usable on the joining day**, then switch it off again afterwards.

**Gold members: Gold 10% picked automatically**
- Scan a Gold member → **Gold 10%** is already selected (if they have uses left). The tag shows "Gold · 10% off · 2 of 2 left · earns 2× Koban".
- Gold = **10% off food and drink, 2 times per Gold year**, and **2 Koban per £1** (Letter 1).
- Letter 1 says Gold 10% is for **booked visits**, so staff still tick "Booked in advance" (OpenTable will tick it by itself later). New switch in Settings: **Gold 10% only on booked visits**. Switch it off and Gold 10% works on any visit with no tick.
- Not using it today? Staff tap **Nothing**.

**Staff PINs: you choose them**
- Add staff: type the name, branch and **a 4-number PIN** (or tap "Make one for me").
- Easy PINs (1234, 0000, 1111…) are refused, and so is a PIN someone else already has.
- **Change PIN** on any person: type the new one.
- The bug where a new person "went away": the PIN card appeared at the top of the page while the new person was added at the bottom of the list. Now the new person goes to the **top**, marked **New**, with their PIN shown right where you typed it.

**Staff devices: a 6-number code instead of only a link**
- Add device → it shows a big code like **975 108**.
- On the iPad or phone: open the staff page (`…/staff`), type the code, done. It works once, for 1 hour.
- The QR is still there too (works for 7 days).
- The PIN keypad no longer jumps when a message appears, so taps land on the right number.

**Overview (was "Today")**
- Choose **Today · 7 days · 30 days · 90 days · 12 months · All time**. It remembers your choice.
- Numbers for that period, with ▲▼ against the period before: new members, visits (and how many came back 2+ times), food & drink, Koban given, Koban used, Gold 10% uses, flagged bills.
- Right now: members, Gold members, what's still on cards, offers opt-in, staff, devices ready.
- Chart by hour (today), by day, week or month: visits, new members, food & drink, Koban given vs used, Gold 10% uses.
- Tables by **branch** and by **staff member** (visits, sales, Koban bills, Gold 10%, how much was taken off, flagged bills).
- What came off the bills (Nothing / Koban / Gold 10%), where new members joined (which QR or link), and who's **closest to Gold**.
- **Live activity** on the right: every join, visit, undo and change as it happens, updating every 15 seconds. New lines light up green. Click a line to open that member.
- Tabs are now: Overview, Members, Join QR codes, Staff & devices, Settings, Connections, **Log (last)**.

**Loyalty v1 removed**
- Gone from Creator Studio: the old Loyalty page, its checklist on Home (e.g. "Ask SevenRooms how visit-based perks work…"), its link in Club 35 → Settings, and the loyalty hint in Create.
- The old `/club`, `/join` and `/staff` addresses on Creator Studio now send people to the Club 35 app, so old QR codes still land somewhere useful.
- Its data is deleted at publish time (1 test member, 3 history lines, 1 device, the old plan, 16 checklist tasks, the "Sanjugo · Club 35" v1 campaign and its £3 December reward cost line). A private backup was saved first: `backups/loyalty-v1-2026-12-17.json` (outside the code folder, never uploaded).

**Bonus Koban for campaigns (new: Club 35 → Settings, at the top)**
- Add a bonus for any campaign, e.g. **Valentine's Day: double Koban on Sun 14 Feb 2027**. There's a "Quick start" button for exactly that.
- What they get: **Double**, **Triple**, any other × (e.g. 1.5×), or **extra Koban** per visit (e.g. +200).
- When: first and last day (same day = one day only), and optionally only some days of the week (e.g. "Quiet nights: Mon & Tue double for 4 weeks").
- Where and who: all branches or some; everyone, Members only, or Gold only. Optional smallest bill (e.g. £50+) and most bonus Koban per visit.
- Double means double what they'd normally earn: a £60 bill earns 120 instead of 60; Gold earns 240 instead of 120. It counts only what they pay (after Koban or Gold 10% comes off), like normal earning.
- If two bonuses fall on the same visit, the guest gets the bigger one, not both.
- **One offer per bill (Letter 1 "no stacking"):** by default a bonus is NOT given on a bill where Koban come off. The staff page says so ("No Valentine's Day bonus when Koban come off… pick Nothing to give the bonus instead"). Each bonus has a switch "Also on bills where Koban come off" for when Yan agrees.
- The form shows a worked example before you save, and warns if it overlaps another bonus.
- Each bonus shows Live now / Coming up / Finished, and "So far: N visits · +X bonus Koban (£X)". Edit, Switch off or Delete any time.
- **Staff do nothing different.** The staff page shows a tag ("Valentine's Day: Double Koban today"), adds it to "Earns", and after Confirm says "incl. +60 Valentine's Day bonus — tell them!"
- **Guests** see it on their card before and during ("Double Koban · Valentine's Day · Sun 14 Feb"), unless you untick "Show it on guests' cards". Their history shows a separate "Valentine's Day bonus" line.
- **Overview** shows a "Bonus live today" banner, "… from bonuses" under Koban given, and a Bonus campaigns table (visits, guests, food & drink, bonus Koban) for the period.
- Wording: say "Double Koban", never "discount" or "deal".
- Tested on this Mac: a one-day ×2 bonus at Angel, then a £60 visit gave 120 Koban (60 + 60 bonus) on the staff page and in the database; the Valentine's bonus showed as "Coming up" and on a test guest's card; saving the other settings left the bonuses alone; rules tests 21/21 (5 new bonus tests). Test data deleted afterwards.

**Wallet:** not touched, as you asked.

### Checked against Yan's approved Letters 1–3 (17 Dec)

**Added, because the letters ask for them:**
- **Prize draws tab** (Letter 1 part 4, T&Cs §4). Monthly draw (up to £200) and Trip to Japan (up to £2,500).
  - Members go in by themselves when they join and visit, one entry per member per draw.
  - "Add free entry" is the no-purchase route (from the form or club35@sanjugo.co.uk). One per person per draw; members can't add a second one.
  - "Pick a winner at random" makes a fair pick and records how many entries there were. Picking closes that draw to new entries.
  - Shows the winner's mobile and email with a "contact by" date (7 days). "Redraw" opens 14 days after the draw, needs a reason, and never picks the same person.
  - "Export entries (CSV)".
- **Gold 10% tab** (Letter 1 part 4, the "Gold 10% tracker").
  - Each Gold member's counter (2 → 1 → 0) and Gold-until date.
  - Their 12-month spend, and whether they'll stay Gold at the re-check.
  - Every 10% use (bill, receipt, staff, booked), plus who is closest to Gold.
- **Log: search by Staff PIN** (Letter 2: "searchable by Staff PIN and receipt number"). Type a PIN from the paper log to see who it is and everything logged against them.
- **Add visit from paper log** (Letter 2: paper backup log by each till).
  - On a member's profile, copy one line from the paper: day, branch, receipt, food & drink total, what came off, Staff PIN.
  - "Check" shows what it earns before you add it. The same rules apply (receipt once only, £35 minimum, caps), and it can go back 31 days.
- **Managers can undo a visit** after the staff page's 15 minutes (member profile → Visits → Undo). Koban, the welcome bonus and Gold uses go back, and its draw entry comes out if that draw is still open.

**Still different from the letters, as you decided (one switch each in Settings):**
- Welcome Koban from the **next** visit. Letter 1 says the joining visit too if £35+, so its "£40 sign-up bill" example works only with the switch on.
- One combined "18 or over + T&Cs" tick. Letter 1 §6D asks for a separate 18+ confirmation.

**Bonus Koban vs Letter 1:**
- Letter 1 §2 lists "Valentine's and Mother's Day promo engines" under **Do NOT build in Phase 1**.
- It's built, but does nothing until a manager adds a bonus. Ask Yan before using it for 14 Feb, and ask whether a bonus may go on bills where Koban come off.
- The T&Cs would also need a line about bonus promotions (phase 2 legal text).

**Not built yet: next phase, or waiting on Yan:**
- **Birthday treat and Gold mid-year gift vouchers.** These need Yan's £ values. The first birthday vouchers are due 1 Feb at the earliest, and the first mid-year gift about 6 months after someone reaches Gold.
- **Koban expiry (12 months) and account deletion (24 months).** These run as nightly jobs. Nothing can expire before Jan 2028.
- **Website, legal and connection work (phase 2, as you said):**
  - the online free-entry form, and final /terms and /privacy text
  - club35.sanjugo.co.uk and the final printed QR codes
  - login codes by text or email, and the Wallet passes

**Tested on this Mac (with made-up members, deleted afterwards):** Overview at 30 days and Today; easy PIN refused; someone else's PIN refused; new staff shown at the top with PIN; device set up by typing the code; staff signed in with the chosen PIN; Gold member → Gold 10% picked, £120 → −£12.00, earns 216 Koban; joined-today member → Koban explains the welcome lock; 40-Koban member → explains the £1 steps; old v1 addresses redirect; rules tests 16/16.

---

## 6. Club 35: log in / log out, redeem codes, birthday box, perks (built 17 Dec, not live yet)

**Guests (My Card)**
- **Birthday box** on the join form: type the day and the " / " goes in by itself, then the month (14 → "14 / ", then 03). A single digit like 5 becomes "05 / ".
- **Log in:** mobile or email → 6-number code (10 minutes, 5 tries) → card opens. Wrong code says how many tries are left.
- **Log out** (top of the page, and in Your details) — and "Log out on all my phones".
- A card can be open on up to 5 phones at once; logging in on a 6th logs the oldest out.
- **Redeem** replaces the "Use your Koban" calculator: pick £1–£10 (or the £5 welcome), get a QR + 6-number code for 30 minutes. Koban only come off when staff record the bill.
- **Your perks**, rewritten from Letter 1: earn rate, welcome £5 (ready / next visit / used), spend up to £10, birthday treat (shows the month, and next year if it was added less than 14 days before), monthly Lucky Pot and Japan draw ("You're in for December"), then the Gold perks (2 per £1, 10% off twice, mid-year gift) with "At Gold" or what's left.
- My Card order: card + QR to show → value → Redeem → perks → history → details.

**Staff page**
- Scan the guest's redeem QR or type the 6 numbers → the guest opens with Koban and their amount picked. Scanning their normal card also finds an open redeem code.
- "Open their card on their phone" QR now works **once, for 30 minutes** (it no longer logs out their other phones).

**Creator Studio → Club 35**
- Member → **Logins** tab (how, phone type, last seen, logged out and why) and **Log out everywhere**.
- Log / live activity: login codes (with the code, for the team to read out), logins, logouts, redeem codes made / used / cancelled.
- Settings: **"Demo: log in with just a mobile or email (no code)"** (off by default — on for demos and branch tests, off before launch; changed 17 Dec from "show the code on screen", since a code on screen protects nothing) and **"Guests' redeem codes last"** (30 minutes).

**Not yet (phase 2):** sending the code by text or email. Until then the team reads it from the Log, or demo mode skips the code. Note for phase 2: when codes are sent, the "we can't find that number" message should become neutral, so nobody can check who's a member.

**Tested on this Mac (made-up member, deleted afterwards):** join with the birthday box ("14 / 04"; month 4 → "04"); perks show April 2027 and "You're in for December"; redeem £8 → staff typed 890 317 → £62.40 bill → −£8.00, earns 54 → guest phone updated by itself; the same code refused afterwards; £11 and £2.50 refused; cancel works; log out → code from the Log → wrong code "4 tries left" → right code logs in; demo mode shows the code and logs in by email; staff QR link logs in once and is refused the second time; Logins tab shows all three phones; Log out everywhere sends the phone back to log in; an old card key (from before today) still opens and moves into the login history. Rules tests 26/26.

**Publishing:** Club 35 app (`wrangler deploy` — adds 3 new empty tables: sessions, login_codes, redeems) then Creator Studio (git push). Cards already open on phones keep working.

---

## What wasn't touched

Keywords, Links and ManyChat; DMs; Campaigns (apart from the campaign name list moving there with the sidebar change); POS.

## Make.com usage

- **Competitors:** 3 accounts × about 6 operations × about 15 checks a month = about 270 operations a month (was about 120).
- **Google Maps:** about 15 checks a month instead of about 4.

That is still small next to the monthly allowance.

## Publishing section 5: three steps, in this order

1. **Club 35 app** (`wrangler deploy` in `club35/`): staff page fixes, chosen PINs, set-up codes, Overview and live activity, bonus Koban, prize draws, Gold 10% tracker, paper-log visits. One new empty table (`device_codes`) and two new columns on visits (`bonus_id`, `bonus_points`) are added by themselves; no member data changes.
2. **Creator Studio** (git push → auto-deploys in about 1 minute): new Overview, Staff & devices screen, Log last, Loyalty v1 removed, old addresses redirect.
3. **Delete the Loyalty v1 data** from the Creator Studio database (after step 2 is live, so the old code can't recreate the tables).

(Sections 1–4 were published the same way on 17 Dec; afterwards Google Maps history was loaded and competitors were checked.)

Rollback: the previous versions are kept (`git revert`, and Cloudflare keeps the last Club 35 version).

## 7. Renamed to Sanjugo Club + feedback button for the branch preview (built 17 Dec, not live yet)

- "Club 35" → **Sanjugo Club** everywhere people read it: guest page, staff page, card image, Creator Studio section, error messages, T&Cs and privacy wording. Wording already saved in Settings under the old name (the offers tick text) reads with the new name automatically. Not changed: the web address (sanjugo-club35…workers.dev), the planned club35.sanjugo.co.uk address and the club35@sanjugo.co.uk contact in the privacy text.
- Till buttons are now called **"Sanjugo Club Koban"** and **"Sanjugo Club Gold 10%"** on the staff page: name the till buttons the same.
- **Feedback:** guest page band "Send feedback" and staff page "Feedback" button → Creator Studio → Sanjugo Club → Overview / Log ("Feedback").
- Tested on this Mac: renamed pages, guest and staff feedback both arrive in the live activity; test entries deleted. Rules tests 26/26.
