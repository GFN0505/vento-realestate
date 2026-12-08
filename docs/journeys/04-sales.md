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
**Starts from:** Unit grid tile → "Start sale", lead → "Start subscription", or ⌘K "New subscription".

**Steps** (stepped sheet, *New subscription flow*, per [the Sales spec](../specs/sales-and-crm.md) slice 3; optionally after *Reserve* "A-14 for Ifeoma Nnaji, 72 hours" from the grid)
1. **Unit** (1, "Start subscription"): pre-selected from the grid; list price from the current price list.
2. **Buyer** (2): pick an existing buyer or add one as in J-SAL-09 (name, phone with country code, email, country of residence, with the duplicate check). KYC as in J-CMP-01 if not yet verified (or "Add KYC later"). Country of residence sets the segment and the default currency. "Next" (3).
3. **Price:** discount with a reason (up to the limit at once, above it sent for approval); buyer pays in NGN, USD, GBP or EUR at the CBN rate (edits need a reason); the price is then fixed in that currency with the ₦ equivalent. "Next" (4).
4. **Plan:** payments' template (outright, 6/12/24 months) → deposit, months, first instalment → schedule preview. "Next" (5).
5. **Review:** every line with Edit; "Email the letter of offer" on. "Create subscription" (6). Total, deposit (due by the offer date) and first instalment stay pinned under every step.
6. Done panel: "SUB-0142 created" → "Open subscription", "Share letter of offer".

**Behind the scenes:** in one transaction: subscription `offered` (offer valid 7 days), payments' schedule created, unit `reserved`, the reservation converted, letter of offer snapshot stored, audit event; the email goes after commit. It becomes `active` (unit `subscribed`) once payments reports the deposit paid and KYC is verified; with nothing received by the offer date it `lapsed` and the unit is available again.
**Done when:** the unit tile turns amber "Reserved for Adaeze Okonkwo" and the subscription shows its schedule; blue once active.
**Watch for:** two agents selling the same unit at once (second gets "A-14 was just reserved by Grace Umeh. Pick another unit."); units on a blocked parcel are refused on every path; discount above the limit (unit held while the Owner decides); price list changed during the flow ("Prices changed…", input kept); offer ended with part of the deposit (stays offered, Home asks to extend or cancel).
**Target:** ≤ 3 minutes, 6 clicks after the buyer exists. **Test:** `e2e/sales/new-subscription.spec.ts` **Status:** draft

## J-SAL-04 · Chase overdue instalments
**Who / how often:** Sales manager, weekly; digest daily.
**Starts from:** "Overdue" card on the Sales home, or *Delinquency list*.

**Steps**
1. *Delinquency list:* filtered by ageing bucket (1–30, 31–60, 61–90, 90+), project, segment; total overdue at the top.
2. Select buyers → "Send reminder" → WhatsApp/SMS/email using the reminder template, preview per buyer with their amount and Paystack account. Send.
3. Open a buyer → log a call outcome or promise-to-pay date in the timeline.

**Behind the scenes:** automatic reminders also go on the schedule set in Settings (e.g. 3 days before, on the day, 7 and 30 days after); replies land in the contact's WhatsApp conversation.
**Watch for:** buyers who opted out of WhatsApp (fall back to SMS/email); reminders stop once paid; promise-to-pay dates pause automatic reminders until then.
**Test:** `e2e/sales/delinquency.spec.ts` **Status:** draft

## J-SAL-05 · Reschedule a payment plan
**Who / how often:** Sales manager, occasionally. Needs approval.
**Starts from:** *Subscription detail* → "Reschedule plan".

**Steps**
1. *Reschedule / restructure a payment plan:* old schedule on the left, new on the right; options: extend term, change instalment amount, add a penalty or waive one.
2. The total outstanding must stay equal (or the difference shown as penalty/waiver). Reason required.
3. "Submit for approval". The approver sees both schedules side by side in the *Approvals inbox*.

**Behind the scenes:** on approval, unpaid instalments are replaced (paid ones never change); old schedule kept in history; buyer notified with the new schedule; audit event.
**Test:** `e2e/sales/reschedule-plan.spec.ts` **Status:** draft

## J-SAL-06 · Default, cancel and refund
**Who / how often:** Sales manager with finance, rare. Needs approval.
**Starts from:** *Subscription detail* → "Cancel subscription" (buyer request) or "Mark as defaulted" (from delinquency).

**Steps**
1. *Cancel / default a subscription:* reason, effective date. Refund calculation shown: amount paid, contractual deductions (each line quotes the contract clause it comes from), refund due, refund currency.
2. "Submit for approval". Approver approves.
3. Finance pays the refund (bank transfer details captured; payment recorded).

**Behind the scenes:** on approval: subscription `cancelled` or `defaulted`, unit back to `available`, unpaid instalments voided, refund liability posted, commission reversed if unpaid (flagged if already paid), buyer documents marked void, audit events.
**Watch for:** refund in the original foreign currency (FX gain/loss posted); partial refunds over time; unit already resold before the refund is paid.
**Test:** `e2e/sales/cancel-and-refund.spec.ts` **Status:** draft

## J-SAL-07 · Allocate and hand over a unit
**Who / how often:** Sales issues allocation; PM and facility hand over.
**Starts from:** "Ready for allocation" card (subscriptions past the allocation threshold, e.g. 50% paid) or *Subscription detail*.

**Steps**
1. "Issue allocation letter" (offered once the subscription is active, KYC verified and the threshold paid; Sales spec slice 5) → confirm "Allocate A-14" → letter drawn from the snapshot and emailed, no approval. Unit `allocated`.
2. When construction completes and the buyer has paid in full: *Handover checklist* (snag items with photos, keys, meter readings, manuals). Buyer or their representative signs on the device.
3. "Complete handover" → *Handover certificate* PDF. Unit `handed_over`; it appears in the estate.

**Behind the scenes:** handover can trigger revenue recognition (policy per project); the deed of assignment becomes available to generate; the facility module starts service charge from the handover date.
**Watch for:** handover with open snag items (allowed, carried as maintenance requests); handover before full payment (blocked unless approved).
**Test:** `e2e/sales/allocation-handover.spec.ts` **Status:** draft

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

