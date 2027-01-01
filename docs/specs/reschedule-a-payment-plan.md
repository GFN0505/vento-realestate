# Reschedule a payment plan

- **Status:** approved by the owner, 20 Dec 2026: all eight [owner questions](#owner-questions-decided) answered as recommended. The architect checked it against the code on main on 20 Dec 2026; its findings are folded in (rows stay in one version, the part-paid split, lazy expiry, the statement email as a system send). Decision records [0053](../decisions/0053-a-reschedule-is-a-record-and-schedule-rows-stay-in-one-version.md) and [0054](../decisions/0054-a-part-paid-row-is-split-by-moving-its-allocation.md) are written. The architect's [build plan](../plans/sales-and-crm-slice-8.md) was approved on 20 Dec 2026, with its three [plan questions](#plan-questions-decided) decided as recommended. **Built** in Sales slice 8, PRs 1–7 (23 Dec 2026); departures are in the plan's *PR N as built* notes and in `docs/design/CHANGES.md`.
- **Module:** Sales & CRM (the schedule, the request, the approval in `sales`) on Payments' seam (the schedule function, the money read, the statement and email). Rides the `finance` flag, as payments slice 6 does.
- **Journeys:** J-SAL-05 (changed: one sheet with **Why?** on it, worked numbers, blockers, what the sale shows after); J-SAL-06 (changed: a waiting reschedule blocks an ending); J-SAL-04 (note: a rescheduled sale leaves *Overdue buyers*).
- **Screens:** see [Screens](#screens-this-spec-adds-or-changes).
- **Decisions:** builds on 0006 (maker-checker), 0024 and 0026 (one approvals engine; `whenNoRule`), 0042 (the Sales–payments seam: stored rows, money on read, the schedule guard), 0043 (receipts carry what the ledger needs; nothing here posts), 0045 (buyer-facing outputs carry only the developer's brand), 0051 (a request freezes what approvers see; money moving expires it), 0052 (reminders once per row and stage). **New records (architect's check, accepted 20 Dec 2026):** (1) [0053](../decisions/0053-a-reschedule-is-a-record-and-schedule-rows-stay-in-one-version.md) *A reschedule is a record and its rows stay in one version*, amending 0042: schedule rows never get a version 2; a reschedule voids the unpaid rows (`rescheduled`) and inserts the new rows beside them, and the version number lives on a `schedule_reschedules` record, as 0051 did for endings; (2) [0054](../decisions/0054-a-part-paid-row-is-split-by-moving-its-allocation.md) *A part-paid row is split by moving its allocation*: an insert-only allocation that moves the paid part to the new part row, which changes a money-integrity trigger (question 1).
- **Approved shape this sharpens:** [payments spec §Reschedule (slice 6, question 16)](payments-and-collections.md#reschedule-slice-6-question-16), its Approvals table, Permissions, flow, acceptance criteria and copy. Nothing here re-opens question 16: the balance stays the same, no interest, penalties or waivers in Release 1, Finance approves, the maker can't. Where this spec thinks the approved shape needs a change, it's an [owner question](#owner-questions), not a silent edit.

## Problem
Tunde Bakare is 80 days behind on Lekki Pearl C-09 and rings Grace: his business had a bad quarter, he can manage ₦2.5m a month from February, not ₦4.2m. Today Grace agrees on the phone, Aisha retypes his remaining instalments in Excel, nobody is sure the new rows still add up to what he owes, reminders keep chasing the old dates, and three months later no one can say what was agreed, by whom, or what the schedule used to be. Grace needs to turn "give me more time" into a correct new schedule in a minute, Aisha needs to see exactly what she's approving, and the buyer needs the new dates in writing the moment it's agreed, without a naira he has already paid moving.

## Persona and job
| Who | Job | How often |
|---|---|---|
| **Sales manager** (Grace Umeh, `sales`) | After a call with a buyer who can't keep up (or wants to finish sooner), propose a new schedule and send it for approval | A few times a month per estate; phone and desktop |
| **Finance manager** (Aisha Bello, `finance`) | Check the new schedule keeps the balance, see what arrears it clears, approve or reject | Same; from the Approvals inbox |
| **MD** (Olumide Bankole, owner) | Trust that arrears aren't quietly rescheduled away; see the history if asked | Rarely, on a specific sale |
| **Buyer** (Tunde, Adaeze, Chidi abroad) | Know the new amounts and dates in writing, and that what they paid still counts | Once per reschedule |

## Success looks like
- **3 clicks and under a minute** from the sale to "sent for approval", with the new schedule shown as each value changes (worked out in the browser by the shared schedule function, under 50 ms on a mid-range phone, no round trip per keystroke).
- **2 clicks for the approver**, with old and new side by side and the facts that matter on one screen (balance, monthly, end date, overdue cleared, reschedules before).
- **The contract total never changes, to the kobo or cent**: before and after a reschedule the schedule adds up to the same total, and the new rows add up to the balance exactly (property test: 10,000 random sales with paid, part-paid and reversed positions, 1–60 months, NGN and GBP).
- **No paid naira moves**: every receipt's "Applied to" lines read the same after a reschedule (API test).
- **Nothing reaches the buyer before approval**; the new schedule is emailed within a minute of it.
- **Never approved on stale money**: a payment or reversal landing while the request waits expires it (concurrent API test).

## What can change (Release 1)
A reschedule spreads the **unpaid balance** over **new months** from a **next due date**, with the same rounding as a new sale. That's all.

| Change | Release 1 | How |
|---|---|---|
| Lower or higher monthly amount | Yes | Through the number of months, 1–60, on purpose beyond the plan template's own maximum (a 12-month buyer can go to 30). The monthly figure updates as the months change, so "₦2.5m a month" is found in a few taps. Fewer months than now is allowed (a buyer finishing sooner). |
| Later start (a payment holiday) | Yes, up to 12 months (question 4) | Through the next due date: today or later, within 12 months of today. |
| Different day of the month | Yes | The next due date's day becomes the day each month (month end when missing), as for a new sale. |
| Number of instalments | Yes | The months. |
| Uneven amounts, a balloon payment, quarterly rows | No | Equal monthly rows, the last taking what's left. Custom rows are the PlanBuilder board, later. |
| Moving one row only | No | A reschedule always re-spreads the whole unpaid balance. To give a buyer a few weeks on one instalment, Sales logs a **promise to pay** (it pauses automatic reminders; J-SAL-04). |
| Changing the deposit | No | Only active sales can be rescheduled, so the deposit is paid. |
| Changing the price, adding interest, a fee or a penalty, waiving anything | No | Question 16: the balance stays the same. The plan's **price change %** was applied once when the sale was made (decision 0040) and is never applied again: moving a 12-month buyer to 30 months doesn't add the 24-month plan's uplift. The sheet says "No interest or charges are added." |
| Unpaid charges (legal fee, survey fee) | Kept as their own rows, re-dated (question 2) | Not folded into the monthly amount. A charge due *with the deposit* that is still unpaid moves to the next due date; a charge due *with the last instalment* moves to the new last date. |
| Changing the plan's currency (a pound plan to naira) | No | The schedule stays in the plan's currency (Sales' rule); cross-currency is R2. |

**The balance** = the sale's balance from the money read (`subscriptionMoney`): everything still unpaid on live rows, instalments and charges, including the unpaid remainder of a part-paid row. The **instalment spread** is that balance less any unpaid charges kept as their own rows (question 2). "Balance stays", the approval amount and the email all use the balance. Paid rows stay exactly as they are, whatever their date (including rows paid ahead).

## How it works

### Paid and part-paid rows
- **Paid rows never change**: same label, date, amount and "Paid 12 Jan" badge; their receipts read the same.
- **Part-paid rows are split** (question 1): what was paid stays as a paid row on its old date, with the same label ("Instalment 3 · ₦1,000,000.00 · Paid 10 Mar", marked "part" on the card); the rest joins the balance. The old row is void (`rescheduled`) and shows under *Earlier schedules*. The paid part moves to the new row by an insert-only allocation that points at the one it replaces (several receipts on the row: one moved allocation each), so receipt amounts never change and, because the label is kept, neither does any receipt's "Applied to" line. A later reversal of that payment then behaves as on any paid row: the part row is unpaid again and overdue from its old date, and the schedule still adds up. The architect confirmed the approved alternative (leave the paid part on a void row) can't be built: the live rows would fall short of the contract total and the money read would show the paid part as credit.
- **A part-paid charge** (a legal fee due with the deposit, part paid after the deposit filled first) is split the same way, its rest kept as its own re-dated row (question 2). This needs the schedule guard's charge rule to read "a charge's live rows add up to its amount" instead of "one live row per charge".
- **New rows are numbered on** from the highest instalment number still live: Adaeze keeps 1, 2 and 3 (part), so her new rows are instalments 4 to 33. Charges keep their names.
- **Unallocated credit** shouldn't coexist with a balance (allocation fills the oldest unpaid row first), but the read doesn't guarantee it, so the server refuses a reschedule when credit is above zero or when the rows it would spread don't equal the money read's balance: "This sale's money doesn't add up. Ask Finance to check its receipts." (audited as an error, never expected).

### Blockers (checked when the sheet opens and again on send and on approval)
In this order, each said at the top of the sheet, with the form read-only and only **Keep schedule**:
1. **Not active**: the ⋯ item shows only on active sales. Offered sales use **Extend offer**; completed and ended sales have nothing to reschedule.
2. **Nothing left to pay**: "Nothing is left to pay on SUB-0142."
   - **Only fees left to pay** (every instalment paid, only a fee or its rest unpaid; plan question 1, 20 Dec 2026): "Only fees are left to pay on SUB-0142. There's nothing to spread over months."
3. **Deposit not fully paid** (possible after a reversal on an active sale): "The deposit isn't fully paid on SUB-0142. Record the deposit before rescheduling."
4. **Cash held for AML review** on the sale: "₦6,000,000.00 is held for AML review on this sale (RCT-0040). Clear it or reverse it before rescheduling." with **Open receipt** for those who see receipts. (Matches the ending's blocker; the sheet never says more than this to Sales.)
5. **A receipt reversal waiting**: "RCT-0040 has a reversal waiting for approval. Decide it first." with **Open Approvals**.
6. **An ending waiting**: "A default is waiting for approval on SUB-0142. Decide it first." (or "A cancellation…").
7. **A reschedule already waiting**: the ⋯ item is replaced by the sale's waiting banner (one pending request per sale).

And the other way round, **while a reschedule waits**: an ending is blocked ("A new schedule is waiting for approval on SUB-0142. Decide it first.", added to the ending sheet's blockers built in Sales slice 7). A **receipt reversal can still be asked for** (a bank recall can't wait for a sales request); if it's approved, the reschedule expires.

### The request is frozen (as decision 0051)
When Grace sends, the server works the new schedule out again from the stored sale (never from the browser's rows) and refuses a different result ("A payment landed on SUB-0142 while you were here. Check the new schedule and send for approval."; the sheet refreshes and keeps what was typed). The request stores: the schedule version it replaces, the money as it stood (received, balance, the unpaid rows and amounts), the inputs (months, next due date, reason, **Why?**), and the **new rows exactly as shown** (labels, dates, amounts, the split part rows, re-dated charges). Approvers see those rows, and approval inserts those rows, never a recomputation on newer data.

### What expires a waiting request
Checked when someone next decides it (Approve), in the same transaction, as the built ending does; the engine's 7-day timeout expires it otherwise. Until then the inbox, the sale's waiting banner and the ending blocker still show it as waiting; that's acceptable, since approving it is what fires the check. Expiring at once from a receipt isn't possible: it would take locks in the opposite order to approval and deadlock. The money check compares the frozen received figure (as the ending does) and recomputes the frozen inputs against the frozen rows. Any one of these expires it ("expired" in the inbox and the sale's Activity):
- **A receipt recorded** on the sale (any method, held cash and Paystack included): "A payment landed after this was asked. Ask again."
- **A receipt reversal approved** on the sale: same words.
- **The next due date has passed**: "The new schedule starts on 14 Apr 2027, which has passed. Ask again with a later date."
- **The sale isn't active any more** (fully paid by a receipt, which also expires it first).
- **The schedule version changed** (can't happen with one pending request, but checked).

Cancelled by the maker (**Cancel request**) or rejected by the approver (with a comment), the sale is unchanged. **Ask again**, on the expired request in the inbox and on the sale's Activity item, is offered to anyone with Sales edit and access to the sale, not only whoever asked first (plan question 3, 20 Dec 2026); it opens the sheet filled with the expired request's months, date, reason and **Why?**. The engine today only audits an expiry; emailing the maker about it is new engine work, left out of v1 (question 8).

### On approval (one transaction)
In the lock order of 0042 (the subscription before its rows and receipts):
1. Re-check: active, same version, same money (received and the receipt set), no held cash, no reversal or ending waiting, next due date today or later. Else expire.
2. A `schedule_reschedules` record is written (from and to version number, inputs, reason, **Why?**, maker, the approval request, approvers, and the rows before and after as frozen data, so *Earlier schedules* can show what was paid on each row).
3. Every unpaid and part-paid live row is voided with reason `rescheduled`.
4. The request's rows are inserted beside the paid ones (split part rows, re-dated charges, new instalments), carrying the reschedule's id, positions continuing from the highest; part-paid allocations are moved to the new part rows. Rows stay in one stored version, so the schedule guard, the money read, reminders and the Finance home read them unchanged; the live rows still add up to the contract total.
5. `sales.onMoneyChanged` runs (the seam rule of 0042; nothing moves, the balance is the same).
6. Audit `sales.schedule.rescheduled` with the approvers; `sales.schedule.voided` (reason `rescheduled`, rows).
7. After commit: the statement of account is drawn as at today and emailed to the buyer with the new-schedule email; notifications to the maker.

Nothing is posted to the ledger (no money moved), no revenue recognition changes, and no letter is reissued: the letter of offer keeps its original schedule annex, and the statement is the buyer's record of the change (question 5).

### Interest, penalties, the plan's price change
Release 1 plans carry no interest and no penalties, and a reschedule adds none. The contract price, including the plan's price change % fixed when the sale was made, is unchanged. The sheet and the approval both say "No interest or charges are added." Late fees, restructuring fees and waivers (the board's "What changes" lines) are later, with their own contract rules.

### Maker-checker
- **Who asks:** `sales.edit` with access to the sale's company and project (Owner, Admin, Sales).
- **Who approves:** `sales.approve`, named in the rule, never the maker (Owner, Admin, Finance by default). Approval key `sales.schedule.reschedule`, label *Reschedule a payment plan*, chip "Reschedules", feature `finance`, `hasAmount: true`, `irreversible: false` (a plan can be rescheduled again), extra condition "Not whoever asked for it", **Approve new schedule**, default rule Any: **Finance**.
- **Nobody else can approve** (`whenNoApprover: refuse`, approved): refused before saving: "Nobody else can approve a new schedule for Victoria Gardens Dev. Ltd. Ask an owner to add an approver in Approval rules."
- **No rule** (`whenNoRule: refuse`, owner question 3, 20 Dec 2026; was `run` in the payments spec): refused before saving, as for receipt reversal and ending a sale: "Rescheduling a payment plan needs an approval rule for Victoria Gardens Dev. Ltd. Ask an owner to add one in Approval rules."
- **Amount on the request** (for rules like "Over ₦50m"): the balance (instalments and unpaid charges) in naira. NGN plans: the balance. Foreign plans: at the **sale's own rate** (`subscriptions.fx_rate`, with its source and date; the one every "≈ ₦" on the sale already uses), rounded half up to the kobo, because an unpaid balance has no receipt rate. Chidi's £19,600.00 at ₦1,960/£ = ₦38,416,000.00.
- **Default rule for existing organizations:** the migration that registers the action adds the Any: Finance rule to every organization that has `sales`, as the ending's migration did. Without it, existing organizations would have no rule on day one.
- **One pending request per sale.** The maker can **Cancel request** any time before a decision.

### Buyer notice
- **On approval**, an email to the buyer from the company's name, on the plan's company letterhead (0045, no Vento Real Estate mark), with the **statement of account** attached (drawn as at approval, showing the new schedule). No separate "revised schedule" PDF: the statement already lists every row, payment and the balance.
- **Statement of account** after a reschedule: the current schedule only, with one line under the summary: "Schedule revised on 22 Mar 2027. Balance unchanged." Earlier versions aren't listed (they would confuse a buyer; under question 1's split no money sits on a void row). Staff see every version on the sale.
- **No email on file**: the approval still applies; the approver's toast and the maker's notification say "Adaeze has no email. Share the statement from the sale." On a phone, **Share** on the statement menu sends the same words through WhatsApp or SMS ("Sharing isn't recorded on the sale.", as built).
- **Email fails**: the schedule stands; the maker is told "The new schedule wasn't emailed to Adaeze. Email the statement from the sale." This email doesn't count towards the statement's 3-a-day limit.
- Nothing goes to the buyer when a request is sent, cancelled, rejected or expired.

### Delinquency, reminders, promise to pay
- **Overdue clears at approval for the voided rows.** New rows start today or later, so a rescheduled sale has nothing overdue and leaves *Overdue buyers*, the Sales and Finance *Overdue* tiles, the MD's arrears and the unit grid's rose marker at once (question 7).
- **While a request waits**, the old schedule applies: rows stay overdue, reminders and Overdue buyers carry on. A buyer who has just agreed new terms and shouldn't be chased can be given a **promise to pay** (Log call), which already pauses automatic reminders.
- **Reminders on new rows (0052):** new rows are new rows, so each gets its own stages (3 days before, on the day, 7 and 30 days after), each sent at most once. Void rows are never reminded again. Accepted edge: a split part row is a new row, so if its payment is later reversed it can be reminded again at a stage the old row already had. At most one reminder per sale per day still holds; the new-schedule email isn't a reminder and doesn't use the day's slot.
- **Promise to pay** on the sale is left as it is (it lapses on its date, at most 30 days out). Manual reminders read the live rows.
- **Defaulted right after a reschedule:** **Mark as defaulted** needs something overdue (built rule), so it's off until a new row is a day overdue, then available as for any sale. The refund quote reads what was received, which a reschedule never changes. **Cancel subscription** stays available throughout (buyer's request).

### Finance home, Collected, refunds
- **Collected this month** and **Received this month**: no change (they read receipts).
- **"82% of what fell due"**: follows the live schedule; a row voided by a reschedule no longer counts as due, a split paid part still does.
- **Overdue** (Finance and MD): drops by the rescheduled arrears, as above.
- **Refund due** queue: no effect (no ending, no refund).
- **Approvals**: the request appears in the Approvals inbox and the approver's Home "waiting for you" list like any approval. No new Finance home tile.

### Foreign-currency plans
The new rows are in the plan's currency, rounded up to the whole pound, dollar or euro, the last taking what's left; each row shows "≈ ₦4,268,880 at ₦1,960/£, CBN" at the sale's rate, display only, as on every schedule. The approval amount is the balance at that same rate. No rate is typed or fetched.

### How many reschedules, and what the sale shows after
- **Any number** (question 6), one at a time: versions 2, 3, … The sheet and the approval say how many before: "Rescheduled once before, on 22 Mar 2027."
- **Payment plan card**: header "Payment plan · 24 months · rescheduled 22 Mar 2027"; the current schedule as today, with split part rows; under it **Earlier schedules (1)**, a disclosure listing each replaced version: "Version 1 · 24 monthly instalments from 14 Jan 2027 · replaced 22 Mar 2027", "Asked by Grace Umeh · approved by Aisha Bello", the reason and **Why?**, and its rows struck through with what was paid on each.
- **Activity**: "Payment plan rescheduled · 30 months from 14 Apr 2027 · approved by Aisha Bello"; requested, cancelled, rejected and expired requests also appear.
- **While waiting**: the sale's waiting banner (as built for endings): "New schedule waiting for approval by Finance", "Asked by Grace Umeh on 20 Mar 2027. The current schedule stays until it's approved.", **See the request**, and **Cancel request** for whoever asked.

## User flow
**Ask (J-SAL-05): 3 clicks, under a minute**
1. Subscription detail (active) ⋯ (1) → **Reschedule plan** (2). Also ⌘K "Reschedule plan" → pick the sale. The sheet (`?sheet=reschedule`; full screen on phones with the button stuck to the bottom) opens filled in: **New months** = the number of unpaid instalments (Tunde: 7), **Next due** = the next date on the plan's day after today (Tunde: 1 Jan 2027), **Reason** = *Buyer asked for more time*. Focus on New months (desktop only).
2. Grace changes the months and the date; the *Old → new* summary (Monthly, Ends, Balance stays) and the *Now* / *New* columns update as she types. She writes **Why?** (required; everyone who can see the sale reads it, the buyer doesn't, so no personal details).
3. "Needs approval by Finance. The current schedule stays until then." → **Send for approval** (3) → toast "Sent to Aisha Bello for approval". The sale shows the waiting banner.

**Approve: 2 clicks**
4. Aisha: Approvals inbox → the request (1): buyer, unit, balance (stays), monthly old → new, ends old → new, overdue now and what it clears, reschedules before, reason and **Why?**, *Now* and *New* side by side → **Approve new schedule** (2) → toast "New schedule approved · emailed to Tunde". Or **Reject** with a comment.

(The approved flow had a separate **Why?** step after the sheet; as for the ending sheet built in slice 7, **Why?** sits on the sheet, which saves a step.)

## Acceptance criteria

**Worked numbers**
- *Tunde Bakare, Lekki Pearl C-09* (golden thread steps 18–19): ₦72,000,000.00, 12 months, deposit ₦21,600,000.00 and instalments 1–5 paid (₦42,600,000.00 received); instalments 6–8 (1 Oct, 1 Nov, 1 Dec 2026) overdue, ₦12,600,000.00, 61–90 days; 9–12 upcoming; no charges. **Given** today is 20 Dec 2026, **when** Grace reschedules over 12 months from 1 Feb 2027, **then** the balance spread is ₦29,400,000.00, the new rows are instalments 6–17 of ₦2,450,000.00 each from 1 Feb 2027 to 1 Jan 2028, the summary reads "Monthly ₦4,200,000.00 → ₦2,450,000.00 · Ends 1 Apr 2027 → 1 Jan 2028 · Balance stays ₦29,400,000.00", and the request amount is ₦29,400,000.00. **On approval**, rows 6–12 are void, Tunde leaves *Overdue buyers*, Lekki Pearl's Overdue figure drops by ₦12,600,000.00, received stays ₦42,600,000.00, and a later default quotes "15% kept ₦6,390,000.00 · refund due ₦36,210,000.00" exactly as before.
- *Adaeze Okonkwo, Victoria Gardens A-14*: ₦89,250,000.00 (₦85,000,000 + legal fee ₦4,250,000 with the deposit), 24 months from 14 Jan 2027 at ₦2,479,167.00 (last ₦2,479,159.00). By 20 Mar 2027 she has paid the deposit and legal fee, instalments 1–2, and ₦1,000,000.00 of instalment 3 (due 14 Mar): received ₦35,708,334.00, balance ₦53,541,666.00. **When** Grace reschedules over 30 months from 14 Apr 2027, **then** the rows read: deposit, legal fee, instalments 1–2 unchanged and paid; "Instalment 3 (part) ₦1,000,000.00 · Paid"; instalments 4–32 of ₦1,784,723.00 from 14 Apr 2027; instalment 33 of ₦1,784,699.00 on 14 Sep 2029; the new rows sum to ₦53,541,666.00 and the whole schedule to ₦89,250,000.00; "Monthly ₦2,479,167.00 → ₦1,784,723.00 · Ends 14 Dec 2028 → 14 Sep 2029".
- *Chidi Eze, Parkview B-02* (GBP): £42,000.00, 12 months, deposit £12,600.00 and instalments 1–4 of £2,450.00 paid, instalment 5 (14 May 2027) overdue. **Given** 20 May 2027, **when** rescheduled over 9 months from 14 Jun 2027, **then** instalments 5–12 are £2,178.00 each and instalment 13 is £2,176.00 on 14 Feb 2028 (sum £19,600.00), each "≈ ₦4,268,880 at ₦1,960/£, CBN" (the last ≈ ₦4,264,960), the balance reads "£19,600.00 ≈ ₦38,416,000", and the request amount is ₦38,416,000.00.

**Sheet and rules**
- **Given** an active sale with something unpaid and Sales edit, **then** ⋯ shows **Reschedule plan**; **given** offered, completed, lapsed, cancelled or defaulted, **then** it doesn't.
- **Given** months outside 1–60, **then** "Pick 1 to 60 months."; a next due date before today, "Pick today or a later date."; more than 12 months out (today 20 Dec 2026), "Pick a date by 20 Dec 2027."; rows too small to round, "40 instalments are too small to round. Use fewer months."; no **Why?**, "Say why, for the approvers."
- **Given** a next due date of 31 Jan 2027, **then** the next rows fall on 28 Feb, 31 Mar, 30 Apr 2027 (the schedule's rule); weekends and holidays never move a date.
- **Given** an unpaid legal fee due with the last instalment, **then** it stays its own row on the new last date and isn't in the monthly amount (question 2).
- **Given** each blocker in [Blockers](#blockers-checked-when-the-sheet-opens-and-again-on-send-and-on-approval), **then** its message shows at the top, the form is read-only, and the server refuses the same way if called directly.
- **Given** the browser's rows differ from the server's (a payment landed while the sheet was open), **then** "A payment landed on SUB-0142 while you were here. Check the new schedule and send for approval.", the sheet refreshes and what was typed stays.

**Approval**
- **Given** a request, **then** nothing on the sale changes until the last approval; the sale shows the waiting banner; the maker sees **Cancel request**; nobody can send a second request.
- **Given** the maker opens the request, **then** **Approve new schedule** is absent and "You asked for this new schedule, so someone else approves it." shows.
- **Given** nobody else can approve (`refuse`), **then** the send is refused before anything is saved, with the message.
- **Given** no rule for the company, **then** the send is refused before anything is saved ("Rescheduling a payment plan needs an approval rule…").
- **Given** a receipt recorded or a reversal approved while waiting, **then** the request expires ("A payment landed after this was asked. Ask again."), the sale is unchanged, and the expired request offers **Ask again**.
- **Given** the next due date has passed by the time of approval, **then** approving expires it with "The new schedule starts on 14 Apr 2027, which has passed. Ask again with a later date."
- **Given** the last approval, **then** in one transaction: unpaid and part-paid rows void (`rescheduled`), the request's rows inserted beside the paid ones under a new reschedule record, the contract total unchanged, every receipt's allocations reading the same, `sales.onMoneyChanged` called, audit with approvers; after commit, the statement emailed.
- **Given** two approvers acting at once, or an approval racing a receipt, **then** exactly one outcome: approved, or expired (concurrent API test).
- **Given** a reschedule waiting, **when** someone opens Cancel subscription or Mark as defaulted, **then** "A new schedule is waiting for approval on SUB-0142. Decide it first." and only **Keep sale**.

**After**
- **Given** an approved reschedule, **then** the card reads "rescheduled 22 Mar 2027", **Earlier schedules (1)** lists version 1 with who asked, who approved, reason, **Why?** and its rows struck with paid amounts; Activity has the event.
- **Given** a second reschedule, **then** version 3 replaces version 2, **Earlier schedules (2)**, and the sheet and approval say "Rescheduled once before, on 22 Mar 2027."
- **Given** a later reversal of the receipt that part-paid instalment 3, **then** the "Instalment 3" part row is unpaid and overdue from 14 Mar 2027, the balance rises by ₦1,000,000.00, and the schedule still adds up (question 1).
- **Given** automatic reminders on, **then** void rows get no reminder, each new row gets its stages once, and the sale gets at most one reminder a day.
- **Given** the buyer has no email, **then** the schedule applies and the toast says "Adaeze has no email. Share the statement from the sale."
- **Given** the statement after a reschedule, **then** it lists the current rows and "Schedule revised on 22 Mar 2027. Balance unchanged."; it never mentions AML.

**Permissions and isolation**
- **Given** a member without Sales edit, **then** no ⋯ item and the procedure refuses ("Only people who edit sales can ask to reschedule a plan."); **given** Sales view or Finance view, **then** they see the banner, the versions and the history.
- **Given** a member limited to another company or project, or another organization's sale id, **then** "not found".
- **Given** `finance` isn't available to the organization, **then** the ⋯ item, ⌘K entry and procedures are absent ("not found").
- **Given** 375 px, **then** the sheet is full screen with a sticky **Send for approval**, the *Old → new* summary first, the new rows as cards behind **Show all 30 rows**, the current schedule behind **Show the current schedule**, numbers on the numeric keypad.

## Behind the scenes
- **Shared function:** the schedule function in `packages/shared` gains a reschedule entry (balance, months, next due date, currency, starting number, carried charges → rows), used by the sheet's preview and by the server. Same rounding: up to the whole unit, the last takes what's left, refused when the last would be ≤ 0.
- **Shared function, detail:** today's schedule builder has no starting number, no "no deposit" mode and caps months at the template's maximum, so the reschedule entry is a new pure function beside it.
- **Records (architect's check):** a `schedule_reschedules` table (see On approval), a nullable `schedule_rows.reschedule_id`, and a database guard tying a reschedule to its approved request (like the ending's). The void reason `rescheduled` already exists in the catalog.
- **Rows stay in one version (amends 0042):** every row keeps stored version 1; "Version 2" on screen is the reschedule record's number. The card and statement drop rows voided as `rescheduled` from the current schedule (rows voided by an ending or a lapse still show), and *Earlier schedules* reads the reschedule records. The import's Undo check "version above 1" becomes "has a reschedule". The alternative, version-2 rows, would mean rewriting the guard and about eight tuned money queries.
- **Moved allocations (question 1):** `receipt_allocations` gains an insert-only, unique `moved_from_allocation_id`. The receipt fit check and every per-receipt sum or "Applied to" read skip allocations that were moved (receipt detail, receipt reversal, repeat-receipt check, Finance home, import statistics, opening positions). The charge rule of the schedule guard reads "a charge's live rows add up to its amount".
- **Ending sheet:** a new `reschedule_waiting` blocker reason in the shared ending schema and errors, looked up with the other ending blockers and in the ending's re-check on approval.
- **Statement email:** a system send for `afterCommit`, which has no signed-in user: it skips the caller's permission check, the statement is drawn without a request context, and it doesn't count towards the statement's 3-a-day limit. The statement snapshot carries the revised-on date.
- **Approvals catalog:** `sales.schedule.reschedule` as in [Maker-checker](#maker-checker); a plug-in with `describe` (title "Reschedule SUB-0098", the facts, both schedules), `excluded` (the maker), `execute` (the transaction above, `StaleError` on any re-check).
- **Audit:** `sales.schedule.reschedule_requested` (subscription, from version, balance and currency, amount in ₦ and the rate, months, next due date, reason, why, request id); `sales.schedule.rescheduled` (from → to version, rows voided count, new rows: count, regular amount, last amount, first and last due date, carried charges, split part rows; balance before and after, equal; approvers via the engine's approval metadata); `sales.schedule.voided` (reason `rescheduled`, rows); the engine's own cancelled, rejected and expired events; `finance.statement.issued` with reason `rescheduled` for the email. Never the buyer's email or phone as a value.
- **Email:** tag `reschedule`; statement PDF attached; from the company's name, reply-to the brand's email, footer "We will never ask you to pay into a new account by email."
- **Notifications:** what the approvals engine already sends (approver "Grace Umeh asks to reschedule SUB-0098 · ₦29,400,000.00"; maker on approval or rejection). No email to the maker on expiry in v1 (question 8).
- **No ledger posting, no jobs.** Statuses and ageing stay worked out on read.
- **Performance:** the sheet and the approval detail are their own chunks; the preview is the shared function, no network per keystroke.

## UI copy
| Where | Copy |
|---|---|
| ⋯ on subscription | **Reschedule plan** · ⌘K "Reschedule plan" |
| Sheet header | "Reschedule plan" · "Tunde Bakare · Lekki Pearl C-09 · 12 months · ₦72,000,000.00" · "Rescheduled once before, on 20 Dec 2026." (only when it was) |
| Fields | "New months" (helper "1 to 60") · "Next due" (helper "Then the same day each month") · "Reason": *Buyer asked for more time*, *Catching up on overdue payments*, *Other* · "Why?" (helper "Anyone who can see this sale can read this. The buyer can't. Leave out personal details.", decision L4; PR 5) |
| Old → new | "Monthly ₦4,200,000.00 → ₦2,450,000.00" · "Ends 1 Apr 2027 → 1 Jan 2028" · "Balance stays ₦29,400,000.00" · "No interest or charges are added." |
| What stays and moves (each line only when it applies) | "Paid rows stay as they are · ₦42,600,000.00 paid" · "₦12,600,000.00 overdue since 1 Oct 2026 moves into the new schedule." · part-paid (Adaeze): "Instalment 3: ₦1,000,000.00 paid stays; ₦1,479,167.00 joins the balance." · an unpaid fee due with the last instalment: "Survey fee ₦250,000.00 moves to 1 Jan 2028, with the last instalment." |
| Columns | "Now" / "New" · "Show all 12 rows" · phones: **Show the current schedule** |
| Routing | "Needs approval by Finance. The current schedule stays until then." · **Send for approval** · **Keep schedule** |
| Blockers | "Nothing is left to pay on SUB-0098." · "Only fees are left to pay on SUB-0098. There's nothing to spread over months." · "The deposit isn't fully paid on SUB-0098. Record the deposit before rescheduling." · "₦6,000,000.00 is held for AML review on this sale (RCT-0040). Clear it or reverse it before rescheduling." **Open receipt** · "RCT-0040 has a reversal waiting for approval. Decide it first." **Open Approvals** · "A default is waiting for approval on SUB-0098. Decide it first." |
| Field errors | "Pick 1 to 60 months." · "Pick today or a later date." · "Pick a date by 20 Dec 2027." · "40 instalments are too small to round. Use fewer months." · "Say why, for the approvers." |
| Refusals | "A payment landed on SUB-0098 while you were here. Check the new schedule and send for approval." · "Rescheduling a payment plan needs an approval rule for Lekki Pearl Estates Ltd. Ask an owner to add one in Approval rules." · "Nobody else can approve a new schedule for Lekki Pearl Estates Ltd. Ask an owner to add an approver in Approval rules." · "Only people who edit sales can ask to reschedule a plan." |
| Waiting banner (sale) | "New schedule waiting for approval by Finance" · "Asked by Grace Umeh on 20 Dec 2026. The current schedule stays until it's approved." · **See the request** · **Cancel request** |
| Ending sheet blocker (new) | "A new schedule is waiting for approval on SUB-0098. Decide it first." |
| Approval detail | Title "Reschedule SUB-0098" · "Tunde Bakare · Lekki Pearl C-09" · "Balance ₦29,400,000.00 · stays the same" · "Monthly ₦4,200,000.00 → ₦2,450,000.00" · "Ends 1 Apr 2027 → 1 Jan 2028" · "Overdue now ₦12,600,000.00 · 80 days · cleared by this" · "Rescheduled before: never" · Reason and Why · "No interest or charges are added." · **Approve new schedule** · **Reject** · maker: "You asked for this new schedule, so someone else approves it." |
| Expired | "A payment landed after this was asked. Ask again." · "The new schedule starts on 1 Feb 2027, which has passed. Ask again with a later date." · **Ask again** |
| Toasts | "Sent to Aisha Bello for approval" · "Request cancelled" · "New schedule approved · emailed to Tunde" · "New schedule approved · Adaeze has no email. Share the statement from the sale." |
| Payment plan card | "Payment plan · 12 months · rescheduled 20 Dec 2026" · a split row (Adaeze): "Instalment 3 · part · ₦1,000,000.00 · Paid 10 Mar" · **Earlier schedules (1)** · "Version 1 · 12 monthly instalments from 1 May 2026 · replaced 20 Dec 2026" · "Asked by Grace Umeh · approved by Aisha Bello" |
| Activity | "Payment plan rescheduled · 12 months from 1 Feb 2027 · approved by Aisha Bello" · "Reschedule asked by Grace Umeh" · "Reschedule request expired: a payment landed" |
| Statement line | "Schedule revised on 20 Dec 2026. Balance unchanged." |
| Email to buyer | Subject "Vento Homes: your new payment schedule for Unit C-09" · "Hello Tunde, as agreed, your balance of ₦29,400,000.00 for Unit C-09, Lekki Pearl is now 12 monthly payments of ₦2,450,000.00 from 1 Feb 2027." · "The last payment is ₦2,450,000.00 on 1 Jan 2028. Payments you've already made are unchanged." · "Pay ₦2,450,000.00 to Zenith Bank {account} (Lekki Pearl Estates Ltd). Payment reference: SUB0098Y." (from 1 Jan 2027, B1; the buyer's own account follows it) · "Your statement of account with the full schedule is attached." · footer "We will never ask you to pay into a new account by email." |
| Email, diaspora | "Hello Chidi, as agreed, your balance of £19,600.00 for Unit B-02, Parkview Residences is now 9 monthly payments of £2,178.00 from 14 Jun 2027." · "The last payment is £2,176.00 on 14 Feb 2028. Payments you've already made are unchanged." · "Pay £2,178.00 by foreign transfer to Access Bank GBP 1234567890 (Parkview Residences SPV Ltd). Payment reference: SUB0143M." (from 1 Jan 2027, B1) |
| Delivery problems | "The new schedule wasn't emailed to Adaeze. Email the statement from the sale." |
| Notifications | "Grace Umeh asks to reschedule SUB-0098 · ₦29,400,000.00" · "New schedule for SUB-0098 approved · emailed to Tunde" · "New schedule for SUB-0098 rejected by Aisha Bello" · "New schedule for SUB-0098 expired: a payment landed after it was asked" |

## Screens this spec adds or changes
| Screen | Board | What changes |
|---|---|---|
| Reschedule plan sheet (row 131) | ReschedulePlan, ReschedulePlanDark, RescheduleMobile | A sheet (`?sheet=reschedule`), not a page; fields months, next due, reason, **Why?**; *Old → new* summary from the mobile board (Monthly, Ends, Balance stays); no fee, late-fee or waiver lines, no "Buyer signs addendum"; **Cancel request** (as built for endings) not "Withdraw request"; blockers at the top |
| Subscription detail, Payment plan card (row 129) | SubscriptionDetail | ⋯ **Reschedule plan**; waiting banner; "rescheduled" in the header; split part rows; **Earlier schedules** disclosure; Activity items |
| Cancel and default sheet | CancelSubscription | New blocker: a reschedule waiting |
| Approval detail: reschedule (Approvals inbox) | Approvals | Facts and both schedules side by side; **Approve new schedule** |
| Statement of account PDF (row 287) | – | "Schedule revised on … Balance unchanged." line; current version only |
| New-schedule email (with the emails row, 295) | EmailReminder pattern | New message |
| ⌘K | – | "Reschedule plan" |

## Domain changes (`docs/DOMAIN.md`)
- **Reschedule:** replace the rules with "*Reschedule a payment plan* (Finance by default; the person who asked can't approve; refused when nobody else can approve or when no rule exists). Spreads the unpaid instalment balance over 1–60 new months from a next due date (today to 12 months ahead), same rounding; the balance and contract total stay the same; no interest, fees, penalties or waivers in Release 1. Paid rows never change; a part-paid row is split, its paid part kept as a paid row with its allocation moved to it; unpaid charges stay their own rows, re-dated (a part-paid charge splits the same way). Unpaid rows become void (`rescheduled`) and the new rows are inserted beside the paid ones, numbered on; each reschedule is a record carrying its version number. Active sales only; one waiting request per sale; next due date at most 12 months away; blocked by held cash, a waiting reversal or ending, or an unpaid deposit; a receipt or approved reversal expires a waiting request when someone next tries to approve it. The buyer is emailed the statement on approval. Any number of times; earlier versions are kept and shown to staff."
- **Instalment:** `void` reads "(sale ended, or replaced by a reschedule)".
- **Ending (subscription):** add "or a reschedule waits" to what blocks a new ending.
- **Statement of account:** add "After a reschedule it shows the current schedule and the date it was revised."
- **Approvable action:** confirm *Reschedule a payment plan* is listed (payments spec added it).

## Journey (J-SAL-05) changes for the caller
- Steps: ⋯ (1) → **Reschedule plan** (2) → **Send for approval** (3), **Why?** on the sheet; defaults (months = unpaid instalments, next date on the plan's day); the *Old → new* summary.
- Behind the scenes: frozen request, split part rows, charges re-dated, statement emailed, no ledger posting.
- Watch for: each blocker; expiry on a receipt, an approved reversal or a passed start date; the ending blocked while waiting; a buyer without an email.
- Worked example: Tunde (golden thread step 19, as the golden thread names him), Adaeze for the part-paid case, Chidi for GBP.
- Tests: `e2e/sales/reschedule-plan.spec.ts` and `e2e/sales/reschedule-plan-click.spec.ts` (every button: ⋯ item, Keep schedule, Send for approval, See the request, Cancel request, Approve, Reject, Earlier schedules, Show the current schedule, Ask again, Share on a phone).

## Out of scope
- Interest, late fees, restructuring fees, penalties and waivers (the board's "What changes" lines); changing the price.
- Uneven amounts, balloon payments, quarterly rows, moving a single row, changing the deposit.
- Changing a plan's currency; cross-currency receipts (R2).
- A buyer-signed addendum or e-signature (R3 e-sign; question 5); reissuing the letter of offer.
- Buyers asking for a reschedule from the buyer portal; bulk reschedules across many sales.
- Rescheduling offered sales (**Extend offer** does that) or construction-linked plans (R2).
- A "rescheduled arrears" report or tile (Reports, R2; question 7).
- Pausing reminders while a request waits (use a promise to pay).

## Owner questions (decided)
All eight answered as recommended by the owner on 20 Dec 2026; the spec above reads as decided.

1. **A part-paid instalment.** The approved text voids it and keeps its paid part on the void row; the architect found that can't be built (the live rows would fall short of the contract total and the paid part would read as credit). *Owner's decision, 20 Dec 2026 (as recommended):* split it: the paid part stays as a paid row on its old date with the same label ("Instalment 3 · part · ₦1,000,000.00"), its allocation moved to that row by an insert-only record, and the rest joins the balance; part-paid charges split the same way. *Why:* it's the only shape that keeps the contract total and every receipt's amounts, and a later reversal simply makes the part row overdue again. Needs a decision record, as it changes a money-integrity trigger.
2. **Unpaid charges (legal fee, survey fee).** *Owner's decision, 20 Dec 2026 (as recommended):* keep them as their own rows, re-dated (with-deposit charges to the next due date, with-last charges to the new last date), not folded into the monthly amount. *Why:* the buyer's letter names the fee, and the ledger and the lawyers need to know which naira is the fee.
3. **Reschedule with no approval rule.** Approved as `run` (goes ahead at once if an owner deletes the rule). *Owner's decision, 20 Dec 2026 (as recommended):* `refuse`, like receipt reversal and ending a sale. *Why:* a reschedule wipes arrears off Overdue buyers and stops the chase, so it shouldn't happen on one person's say even when the rule is gone; it's also simpler to build (every reschedule then has an approval request, so **Why?** and the database guard always have one to point at).
4. **Longest payment holiday.** *Owner's decision, 20 Dec 2026 (as recommended):* the next due date can be up to 12 months from today; no row-by-row editing or uneven amounts in Release 1. *Why:* matches the new-sale rule (first instalment within 12 months) and covers "start again after the harvest or the bonus" without a new control.
5. **Buyer's signed agreement.** The board shows "Buyer signs addendum by e-sign". *Owner's decision, 20 Dec 2026 (as recommended):* no sign-off step in Release 1: the buyer is emailed the new schedule and statement on approval, and a signed variation letter, if the lawyers want one, is uploaded to the sale's documents. *Why:* a signing step would hold a buyer in arrears while paperwork travels; e-sign is R3.
6. **How many reschedules per sale.** *Owner's decision, 20 Dec 2026 (as recommended):* no limit; the sheet and the approval show "Rescheduled once before, on …". *Why:* the approver is the control, and they see the history before deciding.
7. **Rescheduled arrears leave Overdue.** *Owner's decision, 20 Dec 2026 (as recommended):* yes: once approved, the voided rows no longer count anywhere as overdue or as "fell due" (Overdue buyers, tiles, MD arrears, "% of what fell due"); the history stays on the sale and in the audit, and a rescheduled-arrears figure comes with Reports in R2. *Why:* the buyer isn't late on the new schedule, and chasing old dates would contradict what Finance just approved.
8. **Telling the maker a request expired.** The approvals engine only audits an expiry today, and it only expires a request when someone next tries to approve it or after 7 days. *Owner's decision, 20 Dec 2026 (as recommended):* nothing new in v1: the expired request shows in the inbox and on the sale's Activity with **Ask again**. *Why:* the approver who triggered the expiry is the one who'd tell Sales anyway; a maker email on expiry belongs in the engine for every action, not just this one, and can come later.

## Plan questions (decided)
Raised by the architect's [build plan](../plans/sales-and-crm-slice-8.md); all three answered as recommended by the owner on 20 Dec 2026.

1. **Only fees left to pay.** *Owner's decision:* refuse with "Only fees are left to pay on SUB-0098. There's nothing to spread over months.", a blocker after *Nothing left to pay*. *Why:* re-dating one fee is the "move one row" this spec leaves out.
2. **Who sees the sale's Activity card** (where reschedule history shows). *Owner's decision:* everyone with Sales view on the sale, as a unit's Activity. *Why:* they already see the sale, and nothing AML-sensitive is recorded against it.
3. **Who can Ask again.** *Owner's decision:* anyone with Sales edit and access to the sale, not only whoever asked first. *Why:* that person may be away.

## Build questions (decided)
Raised when the API was built (Sales slice 8 PR 3). Questions 1–2 were answered as recommended by the owner on 22 Dec 2026; questions 3–4 came from PR 3's security review and were decided on 22–23 Dec 2026. Questions 5–6 came from PR 4 and were decided on 23 Dec 2026, as recommended.

1. **Held cash for AML review.** *Owner's decision, 22 Dec 2026 (as recommended):* held cash on the sale blocks both asking for a reschedule and approving one, as this spec lists. *Why:* the money position isn't settled while cash is held, so neither step should go ahead on it.
2. **Ledger entry on approval.** *Owner's decision, 22 Dec 2026 (as recommended):* an approved reschedule makes no ledger entry; the audit trail covers it. *Why:* no money moves; only the schedule rows change.
3. **Who sees Why? (L4).** *Owner's decision, 22–23 Dec 2026:* the **Why?** note stays visible to everyone who can view the sale. The PR 5 sheet adds a hint under **Why?** not to put in personal details the whole team shouldn't see.
4. **Ask again and the original asker (I1).** *Owner's decision, 22–23 Dec 2026:* **Ask again** stays as built. The original asker may approve a request that someone else re-sent, and it still takes two people. *Why:* the person who re-sends it is the maker of the new request, so maker-checker still holds.
5. **"Payments you've already made are unchanged." for pound plans.** *Owner's decision, 23 Dec 2026 (as recommended):* the sentence goes in the new-schedule email to every buyer, diaspora buyers included. The *Email, diaspora* row in *UI copy* now carries it.
6. **How long the statement's revised line shows.** *Owner's decision, 23 Dec 2026 (as recommended):* "Schedule revised on … Balance unchanged." shows only until the next payment lands after the reschedule. A later reschedule brings it back. *Why:* once the buyer has paid again, "Balance unchanged." would sit beside a smaller balance.

## Corrections to earlier docs (for the caller)
- (Applied 20 Dec 2026.) The payments spec's reschedule example ("₦29,750,000 unpaid", "Balance stays ₦29,750,000.00") uses Adaeze's *paid* figure; her balance after the deposit and legal fee is ₦59,500,000.00. This spec's numbers replace it.
- Golden thread step 19 reschedules **Tunde Bakare** (C-09), not Adaeze. If the seed rescheduled him, he would no longer be overdue and the J-SAL-04 and J-SAL-06 demos would break; the reschedule should stay a live step (the e2e test does it), with the seed unchanged.
