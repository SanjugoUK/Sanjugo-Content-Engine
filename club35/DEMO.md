# Club 35 — team demo guide (17 Dec 2026)

**Test link (guests and staff):** https://sanjugo-club35.rapid-dust-8baf.workers.dev
**Managers:** Creator Studio → **Club 35** in the left menu

The test link shows an orange "Team preview" band. Nothing here is real money, and nothing is connected to the till.

## Before the meeting (about 10 minutes)

1. In Creator Studio, go to **Club 35 → Staff & devices**.
2. **Add staff:** one person per branch (for example "Demo Shoreditch", "Demo Angel" and "Demo Victoria").
   - You type each person's 4-number PIN (or tap "Make one for me"). Easy ones like 1234 aren't allowed.
3. **Add device:** for example "Demo iPad · Angel".
   - On the phone or iPad you'll use as the staff device, open the staff page and **type the 6-number code** shown (works for 1 hour). Scanning the QR also works.
   - Then add the page to the home screen.
4. **Join QR codes:** keep this tab open on a laptop or screen so people can scan to join.

## Demo script (about 10 minutes)

**1. A guest joins (on their own phone)**
- Scan the Angel join QR. The form opens with Angel already picked.
- Fill in name, mobile and email, tick the box, then Join.
- The card shows **500 Koban** and "Welcome £5 · ready from your next visit".
- Show **Add to Apple Wallet** and **Save card image**.

**2. Staff record a visit (staff device)**
- Type the PIN.
- Scan the guest's QR, or type their code (A 1234) or the last 4 digits of their mobile.
- Enter food & drink **£40** and receipt **1001**, then choose Take off: Nothing → Confirm → **+40 Koban**.
- Point out "Next guest", which locks the page so the next person types their own PIN.

**3. Show the safety checks**
- Record receipt **1001** again. It's blocked with the message "already on Club 35 … by Demo Angel".
- Try Koban on a **£30** bill. It's blocked because the minimum is £35.
- Record **£620**. It's accepted, then shows as a **flagged bill** in Creator Studio → Overview.
- Press **Undo** on the last visit. It's allowed for 15 minutes.

**4. Using Koban**
- On the joining day, the welcome £5 is locked (the agreed rule).
- To show it straight away: Creator Studio → **Club 35 → Settings** → switch on "Welcome usable on the joining day" → Save.
  - Then record a **£40** bill with Koban **£5**. It takes £5 off and earns 35 Koban.
  - The staff screen says which **Club 35** till button to press.
- **Switch the setting off again afterwards.**

**4b. The guest redeems from their phone (added 17 Dec)**
- On My Card → **Redeem Koban**, the guest taps an amount (£1 steps, up to what they can use today) → **Get my redeem code**.
- A big QR and a 6-number code show, valid for 30 minutes. Nothing comes off yet.
- On the staff device, **scan the QR** or **type the 6 numbers**. The guest opens with **Koban** and their amount already picked, plus "Redeem code … · they asked for £X off".
- Enter the bill and receipt → Confirm. The done screen says which till button to press and "redeem code … used".
- Within a few seconds the guest's phone updates by itself ("Redeemed…") and the code can't be used again.

**4c. Log out and log in (added 17 Dec)**
- On My Card, tap **Log out** (top) — the phone goes to the log-in screen.
- Type the mobile or email → **Get my code** → type the 6 numbers → the card opens.
- Where's the code? No text/email sender yet, so:
  - **Demo mode:** Creator Studio → Club 35 → Settings → switch on "Demo: show login codes on the guest's screen" → Save. The code then shows on the phone. **Switch it off after the demo.**
  - **Off (default):** the code shows in Creator Studio → Club 35 → Overview (live activity) and Log, for the team to read out.
- Creator Studio → Members → open the guest → **Logins** tab: every phone (how they got in, phone type, last seen, logged out or not), and **Log out everywhere** for a lost phone.

**5. Gold**
- Creator Studio → **Members** → open the guest → **Make Gold** (reason: "Team demo").
- On the staff device, scan them: **Gold 10%** is already picked. Record **£200** and tick "booked in advance".
  - It takes **£20** off and earns **360** Koban (2 per £1).
  - Gold 10% uses go from 2 to 1.
- The guest's card turns gold and shows "Gold 10% off · 1 of 2 left".

**6. Manager view (Creator Studio)**
- **Overview:** pick Today / 7 / 30 / 90 days / 12 months / All time. Numbers vs the period before, charts, per branch and per staff member, closest to Gold, and a live activity feed.
- **Members:** search, profile, visits, Koban history and log.
  - Adjust Koban, Suspend, Delete.
  - "Open card on a phone" is for guests who change phone.
- **Log:** every action with who did it (staff PIN, manager or guest), as a CSV.
- **Settings:** every number from Letter 1 (an amber note shows if you change one from Letter 1).
- **Gold 10%:** every Gold member's 2 → 1 → 0 counter, every use, and who is close to Gold.
- **Prize draws:** this month's entries (joins + visits), "Add free entry", then "Pick a winner at random". It shows who won, how to contact them within 7 days, and redraw after 14 days.
- **Paper log:** open a member → "Add visit from paper log" → Check → Add visit. In the Log, typing a Staff PIN shows whose it is.
- **Settings → Bonus Koban for campaigns** (top of Settings): tap "Valentine's Day · double" and save. It shows "Coming up" (Sun 14 Feb 2027) and appears on guests' cards. To show it working today, add a one-day Double bonus for today, record a £60 visit on the staff page (Earns +120, incl. +60 bonus), then delete the test bonus.

## After the demo

- Delete the demo members (Members → open → Delete), or keep them for more tests.
- Switch off demo staff and devices if they won't be used again.

## Not in this prototype yet

- The online free-entry form (managers add free entries by hand in Prize draws for now)
- Birthday and Gold mid-year vouchers (waiting for Yan's £ values)
- Automatic expiry (12 months) and deletion (24 months)
- A real Apple/Google Wallet pass that updates itself
- Sending login codes by text or email (phase 2: needs an email or SMS sender; until then demo mode or the team reads the code from the Log)
- The club35.sanjugo.co.uk address
  - Don't print table QR codes until this is set up, because the test link will change.

## Questions for Yan

1. Welcome £5 from the **next** visit (Letter 1 says the same visit if £35+). Which one should we use?
2. Is one combined tick ("18 or over + agree to T&Cs and Privacy") OK?
3. Can a receipt number repeat at the same branch (per till, or does it reset daily)?
4. What are the £ values of the birthday voucher and the Gold mid-year gift?
