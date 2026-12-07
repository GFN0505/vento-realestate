# Sales

## J-SAL-01 · Add units and a price list
**Who / how often:** Sales manager, per project or phase launch.
**Starts from:** *Project detail* → Units, or *Unit availability grid* → "Add units".

**Steps** (per [the Sales spec](../specs/sales-and-crm.md), slice 1)
1. *Units tab on project detail* → "Add units" (1). *Add / bulk-create units:* "Block A, A-01 to A-20, 3-bed terrace, 180 m²" (blocks are the project's areas; a new type is added inline). Add more rows for other blocks and types.
2. "Preview" (2): "60 units will be created" with the unit numbers; existing numbers "Exists · skipped". "Create 60 units" (3).
3. *Price lists:* "New price list" (or "Schedule next phase": raise by %, round to ₦1,000,000) → name, effective from (today or later), price per unit type, per-unit prices for premium plots, charges → "Send for approval" → *Why?*.
4. Finance approves (default rule *Change a price list*) → it's current from its effective date.

**Behind the scenes:** units `available`; the price list is an approval request and changes nothing until approved; approved lists never change; existing subscriptions keep their contracted price.
**Watch for:** bulk create never edits existing units; a type without a price ("its units can't be sold under this list"); two approved lists can't share a date (the newer date wins from that day); units on a blocked parcel show "Blocked · caveat" and can't be reserved; units placed on the estate layout later (R2).
**Target:** under 3 minutes for 60 units. **Test:** `e2e/sales/units-and-prices.spec.ts` **Status:** draft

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
2. **Buyer** (2): pick an existing contact or add one (name, phone with country code, email, country of residence). KYC fields if not yet verified (or "Add KYC later"). Country of residence sets the segment and the default currency. "Next" (3).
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
