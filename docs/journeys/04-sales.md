# Sales

## J-SAL-01 · Add units and a price list
**Who / how often:** Sales manager, per project or phase launch.
**Starts from:** *Project detail* → **Units** tab, *Sales → Units* → **Add units**, the setup checklist's "Add units to {project}", or ⌘K "Add units".

**Steps** (per [the Sales spec](../specs/sales-and-crm.md), slice 1, as built)
1. *Units tab on project detail* → **Add units** (1). The *Add units* sheet (Describe · Preview · Create): one row per run, "Block A, A-01 to A-20, 3-bed terrace, 180 m²". A block that isn't one of the project's areas yet is added with the units. A type that doesn't exist yet comes from **New type** in the row's Type list (name, kind, bedrooms, size). **Add row** for Block B and Block C. "Nothing is created until you confirm."
2. **Preview** (2): "60 units will be created", each unit with its block, type, size and price today; a number that already exists (in any case) reads "Exists · skipped". **Back** keeps every row.
3. **Create 60 units** (3). Toast "60 units added to Victoria Gardens Phase 2". The grid shows the tiles by block, each "No price" until a list is current.
4. *Price lists* → **New price list** (or **Schedule next phase**: **Raise by** %, **Round to** ₦100,000 or ₦1,000,000, pre-filled from the current list with each change shown) → name, effective from (today or later), a price per unit type ("4-bed terrace has no price. Its units can't be sold under this list." warns about a gap), unit prices for premium plots (**Add unit price**), charges ("Legal fee · 5% · with the deposit"), note → **Send for approval** → *Why?* → **Send for approval**. Toast "Sent to … for approval"; the draft reads "Waiting for approval by Aisha Bello" (who decides it now, named as on POs and BoQ changes) with **Cancel request**.
5. Finance approves from *Approvals* (2 clicks: open the request, **Approve Launch prices**) → the list is current on its date (or on the day it's approved, if that's later). Tiles show their prices. A rejection returns the draft with "Rejected by Aisha Bello: {comment}".

**Behind the scenes:** units are `available`; the price list stays a draft until the last approval; approved lists and their prices never change; a unit's list price is worked out from the current list by Lagos date (decision 0040); existing subscriptions keep their contracted price.
**Watch for:** bulk create never edits existing units; a type without a price; two approved lists can't share a date; units on a blocked parcel show "Blocked · caveat" and the project's banner; a project with no land linked reads "Link the land … before selling its units."; units placed on the estate layout later (R2).
**Target:** under 3 minutes for 60 units. **Test:** `e2e/sales/units-and-prices.spec.ts` **Status:** built (slice 1)

## J-SAL-02 · Lead to site inspection to sale
**Who / how often:** Sales agent, daily.
**Starts from:** *Leads pipeline board*, a WhatsApp message landing on a contact, or a realtor-registered lead.

**Steps**
1. "Add lead": name, phone (with country code), email, source, segment, interest (project, unit type, budget). Duplicate check runs on phone and email as you type, with "Open existing"; "Create anyway" asks for a reason and is logged.
2. Drag the card through `contacted` → `site_inspection` (book a date; reminder to the agent; WhatsApp confirmation to the lead) → `negotiation`.
3. From the lead: "Start subscription" → J-SAL-03 with the contact pre-filled. Lead becomes `won`.
4. Or "Mark lost" with a reason (price, location, timing, competitor, no response).

**Watch for:** lead also registered by a realtor (ownership is decided by a person, not the system); diaspora leads in other time zones (show their local time); lost reasons feed the sales dashboard.
**Target:** add lead in under 30 seconds. **Test:** `e2e/sales/lead-pipeline.spec.ts` **Status:** draft

## J-SAL-03 · New subscription with a payment plan
**Who / how often:** Sales agent, several times a week.
**Starts from:** a unit's sheet or page → **Start subscription**, a buyer's page → **Start subscription**, *Sales → Subscriptions* → **New subscription**, or ⌘K "New subscription". Lead → "Start subscription" arrives with leads (slice 4).

**Steps** (stepped sheet, *New subscription flow*, per [the Sales spec](../specs/sales-and-crm.md) slice 3, as built; optionally after **Reserve** on the unit or ⌘K **Reserve a unit**: buyer (or **New buyer** with the duplicate check), note, **Reserve for 72 hours**, "C-05 reserved for Ifeoma Nnaji" with Undo)
1. **Unit** (1, **Start subscription** on the unit): filled in, with its list price and current list ("Phase 2 prices · current since 1 Nov 2026"). From a buyer's page or ⌘K, search the available units by number.
2. **Buyer** (2): search by name, phone or email and pick; the buyer's KYC shows under the name ("KYC verified 12 Nov 2026", or that the offer goes active once it's verified) and "Source of funds is needed at this price" when the rule asks. A unit held for a buyer starts with that buyer. Someone new: **New buyer** (full name, phone, country; +234 makes it Nigeria) with the duplicate check ("This phone number belongs to Tunde Bakare…" → **Use Tunde Bakare**, or **Create anyway** with why), then **Add buyer** and the flow goes on with them.
3. **Price** (3, **Next**): **Add a discount** as % or ₦ with "Choose a reason for the discount" and a note (optional unless Other) ("Up to 5% needs no approval."; above it the line says it needs approval); **Buyer pays in** NGN, USD, GBP or EUR, with the FX rate, its source (CBN, Bank, Manual) and date, filled from the last rate used; a rate far from that one goes for approval. The price is then fixed in that currency. Contract price, Fees and **Total payable** close the step.
4. **Plan** (4, **Next**): the project's plans as cards (the default picked) → deposit (at least the plan's %, as % or amount), months, first instalment date; the schedule as it will be, with **Show all 26 rows**.
5. **Review** (5, **Next**): every line with **Edit**; "Email the letter of offer to a••••@gmail.com" on. **Create subscription** (6), or **Send for approval** with **Why?** above the limit. Total payable (contract price and fees), deposit (due by the offer date) and first instalment stay pinned under every step, with **Cancel**, **Back** and **Next**; each step opens at its top.
6. Done panel: "SUB-0142 created. A-14 is reserved for Adaeze Okonkwo until 14 Dec. The deposit of ₦28,560,000.00 is due by then." → **Open subscription**, **Share letter of offer** (on a computer the PDF downloads, with a message saying so). Sent for approval: the unit stays held while the approver decides, **Open Approvals**, and *Sales → Subscriptions* says "1 offer is waiting for approval." A project without letter terms: the letter is made but not emailed or shared ("Parkview Residences has no letter terms yet…"); **Set letter terms** on the subscription, then **Extend offer** issues it with them.

**Behind the scenes:** in one transaction: subscription `offered` (offer valid 7 days), payments' schedule created, unit `reserved`, the reservation converted, letter of offer snapshot stored, audit event; the email goes after commit. It becomes `active` (unit `subscribed`) once payments reports the deposit paid and KYC is verified; with nothing received by the offer date it `lapsed` and the unit is available again. A refusal (prices changed, plan changed, unit just taken) keeps everything typed and opens the step that can fix it.
**Done when:** the unit's sheet reads "On offer to Adaeze Okonkwo · SUB-0142", the buyer's page lists it under Relationships, and the subscription shows its schedule; blue once active.
**Watch for:** two agents selling the same unit at once (second gets "A-14 was just reserved by Grace Umeh. Pick another unit."); someone else's hold has no **Start subscription** ("Held by Grace Umeh. Ask them to release it or start the subscription, or pick another unit."); units on a blocked parcel are refused on every path; discount above the limit (unit held while the Owner decides); price list changed during the flow ("Prices changed…", input kept); offer ended with part of the deposit (**Extend offer** on the subscription, by up to one offer period, with a reason).
**Target:** ≤ 3 minutes, 6 clicks after the buyer exists. **Test:** `e2e/sales/new-subscription.spec.ts`, `e2e/sales/reserve.spec.ts`, `e2e/sales/reserve-and-subscribe-review.spec.ts` **Status:** built (slice 3; changed: the lead entry point follows with leads; Reserve is inline on the unit, or ⌘K **Reserve a unit** picks one)

## J-SAL-04 · Chase overdue instalments
**Who / how often:** Sales manager or agent, weekly; Home daily.
**Starts from:** Home's **Overdue** tile, the *Overdue buyers* panel or "Tunde Bakare promised to pay today" in *Your queue*; *Sales → Overdue buyers*; or ⌘K "Go to Overdue buyers". Shown only when the organization has Finance on.

**Steps** (Sales slice 7 plan, PR 6, as built for the Sales side)
1. *Overdue buyers* (1): "₦12,600,000 overdue · 1 buyer" at the top ("≈" when a foreign-currency sale is in it, with each currency's own total underneath). Chips **All · 1–30 · 31–60 · 61–90 · 90+ days**, **Where buyers live** (Local, UK, US…), **Oldest first** or **Largest amount first**, search by buyer, phone, unit or SUB; the project filter in the top bar applies. 25 a page. Each row: buyer and where they live, unit and project, the amount (then "≈ ₦…" for a foreign sale, then the instalments), the bucket with "1 Oct 2026 · 75 days", the last contact on two lines ("Called 15 Dec" / "Promised 15 Dec"), **Log call** and ⋯ (**Send reminder** to that buyer, **Download statement**, **Open subscription**). On a phone each card leads with the name and bucket, the amount on its own line, and **Call** (filled) beside **Log call**.
2. Tick buyers (on a phone, **Select** first), up to 50 → **Send reminder** (2). *Send reminder* sheet: each buyer's email exactly as it goes (masked address, subject, lines with the amount and the account to pay into). Buyers who won't get one say why: "No email on file", "Reminded today already", "Today’s reminder couldn’t be sent", "Paused by finance"; a promise reads "Tunde promised to pay on 15 Dec. This reminder will still go.". **Send 1 reminder** (3) → "Reminder sent to Tunde Bakare", and the picked buyers are let go. Between 8pm and 8am Lagos the sheet says so as it opens, in amber ("Reminders aren’t sent between 8pm and 8am Lagos time. Send them after 8am."), and the button reads **Send 1 reminder (after 8am)**, off; the server decides either way. On a phone with one buyer, **Share** sends the same words through WhatsApp or SMS ("Sharing isn’t recorded on the sale.").
3. **Log call** (on the row, the sale's *Calls and reminders* card, or the phone's chase strip under the sale's header with **Call**), under "Tunde Bakare · C-09" and "₦12,600,000.00 · 75 days": **Reached · No answer · Promised to pay · Disputes the amount**; a promise asks for the date (today up to 30 days ahead, a week ahead to start with); an optional note (500 characters, only your sales team sees it) → **Log call** → "Call logged". An open promise says "This replaces Tunde’s promise to pay on 15 Dec.".
4. On the sale: *Calls and reminders* lists calls and reminders together, newest first, with the promise on top; **Remove note** (Sales edit or Compliance edit, who sees "A note is on this call (only the sales team can read it)" where they can't read it) erases a note's words and keeps the call. **Statement** on the *Payment plan* card: **Download PDF**, **Share** on a phone, **Email to buyer** (Sales create or Finance edit) after "Email statement to t•••@example.com?" → **Email statement**.

**Behind the scenes:** ageing comes from payments' read model (oldest overdue row; overdue the day after its due date, no grace period). Automatic reminders (payments slice 4) go by email at 08:00 Lagos, 3 days before a due date, on the day, and 7 and 30 days after while unpaid, at most one a day per subscription; they stay off until someone in finance turns them on in *Settings → Payment plans*. A manual send uses one request key per open sheet, so a retry never sends twice. A promise pauses automatic reminders until the day after it. Notes are stored and shown as plain text.
**Watch for:** reminders stop once paid; buyers without an email are counted in the selection bar and skipped; a diaspora buyer's reminder is in the plan's currency with the account for that currency; a statement already emailed today is refused ("A statement already went to this buyer today."); a sale that has ended takes no new calls.
**Target:** ≤ 1 minute and 3 clicks from Home to a sent reminder. **Test:** `e2e/sales/delinquency.spec.ts`, `e2e/sales/delinquency-click.spec.ts` **Status:** built (Sales side, slice 7 PR 6; changed: WhatsApp/SMS sending is Share from a phone for one buyer; the Finance pieces (reminders switch, refunds) come with PR 7)

## J-SAL-05 · Reschedule a payment plan
**Who / how often:** Sales manager, occasionally. Needs approval.
**Starts from:** *Subscription detail* → "Reschedule plan".

**Steps** (payments spec, slice 6)
1. *Subscription detail* (active) ⋯ **Reschedule plan** (1). *Reschedule plan sheet:* the unpaid balance (a part-paid instalment's remainder included) over **new months** (1–60) from a **next due date** (today or later), same rounding rule; now on the left, new on the right; "Balance stays ₦29,750,000.00". Reason.
2. **Send for approval** (2) → **Why?** → **Send for approval** (3). Finance sees both schedules side by side in the *Approvals inbox* and **Approve new schedule**.

**Behind the scenes:** on approval (*Reschedule a payment plan*, default Finance, maker excluded), unpaid and part-paid rows become void (their paid parts stay), the new rows are version 2, the old version stays in history, the buyer is emailed the new schedule, audit event. No penalties or waivers in Release 1.
**Watch for:** a payment landing while the request waits (it expires: "A payment landed after this was asked. Ask again."); one pending reschedule per subscription; offered subscriptions can't be rescheduled.
**Test:** `e2e/sales/reschedule-plan.spec.ts` **Status:** draft

## J-SAL-06 · Default, cancel and refund
**Who / how often:** Sales manager with finance, rare. Needs approval.
**Starts from:** *Subscription detail* → "Cancel subscription" (buyer request) or "Mark as defaulted" (from delinquency).

**Steps**
1. *Cancel / default a subscription:* reason, effective date. Refund calculation shown: amount paid, contractual deductions (each line quotes the contract clause it comes from), refund due, refund currency.
2. "Submit for approval". Approver approves.
3. Finance pays the refund at the bank, then **Record refund payment** on the subscription (payments slice 5: amount up to what's still due, paid on, from account, reference; part payments over time).

Deductions come from the project's **refund terms** on the letter terms sheet (% kept on cancellation, % kept on default, each with its clause); the cancel sheet may **Change deduction** with a reason, shown to the approvers.

**Behind the scenes:** on approval: subscription `cancelled` or `defaulted`, unit back to `available`, unpaid instalments voided, refund liability posted, commission reversed if unpaid (flagged if already paid), buyer documents marked void, audit events.
**Watch for:** refund in the original foreign currency (FX gain/loss posted); partial refunds over time; unit already resold before the refund is paid.
**Test:** `e2e/sales/cancel-and-refund.spec.ts` **Status:** draft

## J-SAL-07 · Allocate and hand over a unit
**Who / how often:** Sales issues allocation; PM and facility hand over.
**Starts from:** Home's queue "A-14 ready for allocation · 52% paid", the Subscriptions chip **Ready to allocate**, or *Subscription detail*.

**Steps**
1. **Issue allocation letter** (1) on the Home row opens the subscription on the confirm "Allocate A-14 to Adaeze Okonkwo?" ("Adaeze Okonkwo has paid 52% (₦46,450,000.00 of ₦89,250,000.00) … It can't be undone", "Email the letter to a•••@example.com" on, showing the address as masked; with no email on file it's off and disabled, "No email on file. Share it after.") → **Allocate A-14** (2) → "Allocation letter AL-0031 emailed to Adaeze Okonkwo". No approval. Unit `allocated`; the header reads "Allocated 15 Dec 2026", the *Documents* card has AL-0031 v1 with **Download PDF**, **Share** (phones) and **Email again**, and **Reissue letter** (asks **Why?**, same AL number, v2; 20 versions at most). When Reissue can't run (the 20th version, KYC no longer satisfied, placeholder terms) it isn't offered and the card says why in its own words. With the email off or none on file: "A-14 allocated · AL-0031" with **Share**. The button is offered once the sale is active or completed, cleared % paid (held AML cash left out) is at the threshold (Settings → Sales, 50% by default), KYC is satisfied, nothing is overdue, the land isn't blocked and the project has its letter terms; otherwise it's off, and the *Documents* card says why ("38% paid · allocation from 50%", "30% cleared · allocation from 50%" when AML cash is held). A Home link to a sale no longer ready drops `?allocate=1` and shows the sale.
1b. **Upload signed contract** on the *Documents* card's *Contract of sale* (Sales edit). The sheet "Upload signed contract · Contract of sale · A-14 · Adaeze Okonkwo" (full screen on phones): drop the PDF on a computer or **Choose file** ("PDF, up to 25 MB. Scan every signed page into one file."), **Signed on** (optional: not after today, not before the sale) and a **Note** (optional), the file's progress, **Upload contract** → "Signed contract uploaded · v1". The card reads "Contract of sale v1 · Signed 3 Jan 2027 · uploaded 4 Jan 2027 by Grace Umeh" with **Download** (always a download) and **Upload new version**; earlier versions sit behind **Earlier versions · 1** ("Removed versions · n" for owners and admins once every version is removed). Once the PDF has uploaded the drop box folds into the file's row, with **Replace file**. An owner or admin removes a wrong upload with **Remove this version** (asks **Why?**; hidden, never deleted; struck through for them with who and why) → "Contract v2 removed", and the version before it is current again. Opening a contract needs Compliance view as well as Sales view: Facility and an auditor see only "Signed contract on file". Generating and e-signing the contract is R3 (J-DOC-01).
2. When construction completes and the buyer has paid in full: *Handover checklist* (snag items with photos, keys, meter readings, manuals). Buyer or their representative signs on the device.
3. "Complete handover" → *Handover certificate* PDF. Unit `handed_over`; it appears in the estate.

**Behind the scenes:** handover can trigger revenue recognition (policy per project); the deed of assignment becomes available to generate; the facility module starts service charge from the handover date.
**Watch for:** held cash (said beside the % on the *Documents* card), an overdue instalment, a blocked parcel ("Caveat on Plot 22, Folu Ayo blocks allocation on Victoria Gardens Phase 2. Ask Land & legal."), placeholder letter terms (**Set letter terms**), a reversal after allocation ("Allocated at 52% paid; now 38% paid."), Undo of an import refused once a sale is allocated or has a signed contract; a contract upload that's a photo or over 25 MB (refused before it uploads), offline (**Upload contract** waits); handover with open snag items (allowed, carried as maintenance requests); handover before full payment (blocked unless approved).
**Test:** steps 1 and 1b `e2e/sales/allocation.spec.ts`, `e2e/sales/allocation-click.spec.ts` and `e2e/sales/contracts-click.spec.ts`; handover gets its own spec in R4. **Status:** built (slice 6) for steps 1 and 1b, changed (the blocked-land case is shown on Victoria Gardens Phase 2: no sale can exist on Abuja Heights' blocked plots), steps 2–3 draft (R4)

## J-SAL-08 · Pay a realtor's commission
**Who / how often:** Sales manager approves, finance pays; monthly.
**Starts from:** *Commissions list* filtered to `earned`.

**Steps**
1. *Commission detail:* subscription, rate, which receipts earned it, amount earned to date, already paid.
2. Select earned commissions → "Approve for payment" (approval rule) → finance records the payment with WHT deducted (shown before payment).

**Behind the scenes:** commission earned only on cleared receipts; payment posts to the ledger; the realtor sees `paid` in their portal with the WHT credit note.
**Test:** `e2e/sales/commission-payout.spec.ts` **Status:** draft

## J-SAL-09 · Add a buyer
**Who / how often:** Sales manager or agent, several times a week, often on a phone at the site office.
**Starts from:** *Sales → Buyers* → **Add buyer**, ⌘K "Add buyer", or a contact's page → **Add as buyer** (a vendor or contractor who is buying).

**Steps** (per [the Sales spec](../specs/sales-and-crm.md), slice 2, as built)
1. **Add buyer** (1). The sheet (full screen on phones): **Person** or **Company**; full name (a company adds its RC number); **Phone (WhatsApp)** as a country code and the number (a pasted "+44 …" moves its code into the picker); email (optional); **Country of residence**, which shows the segment, e.g. "Diaspora · UK · usually pays in GBP"; a **Time zone** only for countries with several (US, Canada, Australia…); city and address (optional). The phone's code follows the country until a number is typed.
2. Once the phone, email or RC number is complete and the field is left, the sheet checks every contact: "This phone number belongs to BUA Distributors Ltd (vendor)." → **Use BUA Distributors Ltd** adds the buyer role to that contact, fills only what it lacks and says what it kept ("Kept their email."), then opens the buyer's page; "This email belongs to Chidi Eze (buyer since 12 Oct)." → **Open Chidi Eze**. A contact the person can't open stays unnamed ("… belongs to another contact.") and offers only **Create anyway**. **Create anyway** asks **Why?** (kept in the audit trail with the contacts shown, never the phone or email); an RC number match can't be created anyway.
3. **Save buyer** (2). Toast "Ifeoma Nnaji added as a buyer" with **Open**. The list shows them with their segment and "Not collected".
4. Later: **Edit buyer** on their page (a contact who is also a vendor is read-only here unless the editor could edit the vendor: "… Change its name and phone from Vendors."); owners and admins **Archive buyer** from ⋯ with Undo, and **Restore buyer**.

**Behind the scenes:** phones are stored in E.164 and matched by a key that also reads vendors' local numbers; the server checks for duplicates again on every save, so a skipped or raced check still asks; `sales.buyer.created`, `.duplicate_overridden`, `.updated`, `.archived`, `.restored` in the audit trail and the contact's Activity.
**Watch for:** a buyer abroad shows their local time on their page ("13:04 in Manchester"); a vendor contact keeps its own name and phone when it becomes a buyer; an edit someone else saved first offers **Check the latest**.
**Target:** under 30 seconds, 2 taps after typing. **Test:** `e2e/sales/buyers.spec.ts` **Status:** built (slice 2)

## J-SAL-10 · Share availability and prices
**Who / how often:** Sales manager or agent, several times a week; often on a phone, answering "what's left?" on WhatsApp.
**Starts from:** *Sales → Units* (a project picked) or the project's *Units tab* → **Price sheet**, or ⌘K "Share price sheet".

**Steps** (per [the Sales spec](../specs/sales-and-crm.md), slice 3)
1. **Price sheet** (1). The *price sheet sheet* previews the branded sheet: "Victoria Gardens Phase 2 · 18 of 60 units available · prices as at 8 Dec 2026, 14:05", "From Phase 2 prices, current since 1 Nov 2026", and what was left out ("Left out: 24 blocked by the caveat on Plot 22 · 3 without a price").
2. **Share** on a phone (the share sheet, WhatsApp) or **Download PDF** on desktop (2). The *price sheet PDF* (design price-sheet.md §8): a band in the company's colour with its logo and tagline, the project name, location and "Prices as at"; one table of home type, price with its finish state, units left or "Sold out", and plan names; the validity note and the contact bar. No unit numbers, sizes or blocks.
3. For a link that stays current: **Create link** (2) → **Copy link** or **Share link** (3). Toast "Link created. Anyone with it sees available units and prices." The *public price sheet page* shows the same, live, in one column on a phone, with **Download PDF**. *(Changed: no QR code, §8.)*
4. Later: **Turn off link** (2 from the Units page), with Undo on the toast ("Link turned off"); the same address works again.
5. For buyers weighing several projects: **All projects in {company}** at the foot of the sheet → **Download combined PDF** (one table per project, up to 50; projects with no current list or nothing to sell are named as left out).

**Behind the scenes:** prices only from the current approved list (decision 0040); only sellable units; the page is read live, `noindex`, cookie- and analytics-free, rate-limited, and shows nothing about buyers, reservations, discounts or staff; `sales.price_sheet.issued` and the link events in the audit trail.
**Done when:** the buyer has the PDF or link and sees only what's available today at approved prices.
**Watch for:** no current price list (Share, Download and Create link off with the reason; a live link says prices aren't available); a scheduled list taking over at Lagos midnight (the link changes by itself; an old PDF keeps its "as at"); units on blocked land (left out, never marked); every unit taken (the staff sheet says so; the link shows "All units … are taken"); a turned-off link (404 page that names no one); too many views (429 "Too many requests. Try again in a minute."); no branding yet (the name wordmark and default colour, with a nudge to Branding).
**Target:** 2 taps for the PDF, 3 for a link, under 15 seconds. **Test:** `e2e/sales/price-sheet.spec.ts` **Status:** changed (built in Sales slice 3 PRs 2 and 5; the §8 table replaces plan cards and the QR code; the combined sheet added)

## J-SAL-11 · Send a buyer application form and review it
**Who / how often:** Sales agent sends, several times a week; the prospect fills it in once; Sales manager reviews daily.
**Starts from:** *Buyers* → **Send application form**, a unit sheet's ⋯, ⌘K "Send application form"; reviewing from Home's "Application from … to review" or *Applications*.

**Steps** (per [the Sales spec](../specs/sales-and-crm.md), slice 4)
1. **Send application form** (1). *Send application form sheet*: project (remembered), the prospect's name and phone (optional), what they're considering (optional: unit or type, plan). **Create link** (2) → **Share** (3) to their WhatsApp. Toast "Application link ready for Adaeze. It works once and expires on 22 Dec." For a walk-in: **Print form** (the *blank application form PDF*).
2. The prospect opens the *public application form* (the company's branding and intro): *About you* · *Your ID* (type, number, expiry, a photo or scan, JPEG or PDF) · *Work and funds* (source of funds whenever the rules require it) · *Public office* · *More about you* (the company's chosen questions) · *What you're interested in* · *Declaration* (tick and typed full name) → **Submit application**. "Thank you, Adaeze. Vento Homes has your application and will be in touch."
3. Home (anyone who can accept or decline applications: Sales, owners and admins by default): "Application from Adaeze Okonkwo to review" (slate when new, amber after 3 days, rose after 14; oldest first, **Show all N** opens the *To review* chip) → **Review** (1). The Applications list's rows open the same page, and the Buyers tab's *Applications* badge counts what's waiting in the companies and projects you can see. *Application review*: who they are, the ID as •••••6789 with its scan as **Download** only (never opened in the browser), work, funds and public office, the company's extra questions (a joint applicant marked *For information only*), what they're interested in ("Still available"), and the declaration they agreed to. People without Compliance view read "Ask someone who handles KYC to see the ID." The duplicate check sits beside it: "This phone number belongs to Chidi Eze (buyer since 12 Oct)." with **Use Chidi Eze** and **Open Chidi Eze**; "This ID is already on Chidi Eze's KYC." offers only **Use** or **Decline**. A match you can't open is never named.
4. **Accept** (2) (it needs Sales create and Compliance edit; a buyer in a country with several time zones has theirs chosen first; or **Use {name}** for a match, or **Accept anyway** with a Why? when a phone, email or RC number matches): the buyer exists with KYC "Pending verification" and their answers under "From their application" on their page. Done panel "Adaeze Okonkwo is a buyer. KYC is waiting for verification." → **Open buyer**, and, if they named a unit that can still be sold, **Reserve A-14** (a separate sheet with Adaeze already picked) and **Start subscription**. Or **Decline** (a dialog "Why are you declining?": Incomplete, Duplicate, Not a fit, Asked us to stop, Other with a note); *Asked us to stop* reads **Decline and erase details** and erases their details at once. If the server refuses (an ID now on another buyer's KYC, a buyer who already has a different ID, a person accepted onto a company, someone else got there first), the reason shows in place with what to do.
5. Someone else verifies the KYC as in J-CMP-01.

**Setup (once per company):** *Settings → Application form* (its own section after Sales): pick the company, turn on optional questions (next of kin, employer, preferred contact method, how they heard about us, joint applicant for information only), write the intro and declaration → **Save form**. KYC questions are fixed.
**Behind the scenes:** the ID number is encrypted on arrival and hashed for matching (decision 0041); the scan goes to private storage and becomes the KYC document on Accept; nothing is reserved and no price changes; declined applications' personal data is erased after 90 days (owner question 18), and a submission nobody reviewed within 90 days is erased and reads "Nobody reviewed this application within 90 days, so its details were erased. Send them a new form." with no actions; `sales.application.*` in the audit trail, never with values. **Send again** works on a link that was sent, expired or withdrawn by a person (never on a replaced, locked or erased one). People who can only read *Settings → Application form* see the saved form's preview and its PDF.
**Done when:** the prospect is a buyer with KYC pending verification, ready for a subscription.
**Watch for:** a link used, expired or withdrawn ("This application link has already been used or has expired."); two submits at once (one saved); a wrong NIN length or missing scan (field errors, input kept); an ID already on another person's KYC (can't be a new buyer); abuse (rate limits, honeypot, a link locked after 10 refused submits, with its sender told); a company's options changed after a form was answered (it keeps the declaration it was answered under); the accepter can't verify the same KYC. The slice stays `internal` until the security audit covers the public form.
**Target:** 3 taps to send; 2 to accept; about 5 minutes for the prospect on a phone. **Test:** `e2e/sales/applications-send.spec.ts`, `e2e/sales/application-form.spec.ts`, `e2e/sales/application-review.spec.ts` **Status:** built (slice 4; changed: **Reserve A-14** opens a sheet with the buyer already picked)

