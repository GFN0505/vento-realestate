# Payments & collections

- **Status:** approved by the owner, 8 Dec 2026: all sixteen open questions answered as recommended. Next: the architect's plan for slice 1
- **Module:** two halves on one seam. **Plans and schedules** (slice 1) sit with Sales & CRM (`sales`): Sales can't sell without them, and Sales' people read them. **Money** (receipts, collection accounts, reversals, refunds, reminders, Paystack, statement import) is Finance (`finance`), as `docs/PRODUCT.md` puts receipts and collection under Finance.
- **Journeys:** J-FIN-09 (new: set up payment plans and collection accounts), J-FIN-01 (changed: one allocation rule, credit, cash held for AML review), J-FIN-04 (changed: Release 1 takes a receipt in the plan's own currency), J-FIN-05 (changed: approval rule, recorder excluded), J-SAL-03 (plan step: the schedule preview), J-SAL-05 (changed: a lean reschedule), J-SAL-04 and J-SAL-06 (the money side), J-ONB-03 (paid to date as one opening position), J-FIN-02 and J-FIN-03 (later slices). See [Journeys](#journeys).
- **Screens:** see [Screens this spec touches](#screens-this-spec-touches)
- **Decisions:** builds on 0004 (money: `numeric(14,2)`, decimal library, currency and FX beside every amount, append-only), 0005 (statutory rules as data), 0011 (audit), 0012 (UUID v7, same-organization keys), 0014 (company is a view filter), 0017 (email), 0018 ("company" on screen), 0022 ("Vento Real Estate"), 0024 and 0026 (one approvals engine; `whenNoRule`), 0033 (imports), 0036 (contacts with roles), 0037 (documents from a snapshot), 0040 (a signed price never reads the list again). **New records needed (architect):** (1) *The Sales–payments seam* (shared with Sales' record): instalments are stored rows, their status is worked out on read, and `subscriptionMoney` is the only way anyone reads money; (2) *Receipts and the ledger*: what a receipt carries so the ledger can post it, and how receipts recorded before the ledger ships are posted (question 12); (3) *Paystack per company* (slice 7): each company connects its own Paystack account, keys encrypted like ID numbers (0041).
- **Release plan:** [§2](../release-plan.md#2-release-1-mvp-sell-collect-and-build) Release 1: plan templates, schedules, record receipt, receipt PDF, reverse with approval, FX with its source, Paystack, bank statement import with exact-match rules, delinquency and reminders, reschedule, cancel and refund. R2: cross-currency receipts, construction-linked plans, WhatsApp two-way, SMS.
- **Feature flags:** slice 1 rides `sales`; slices 2–6 ride `finance`; slice 7 `finance.paystack`; slice 8 `finance.bank_import`; all in the catalog already, each at `internal`. No catalog change (question 2 asks for a release hold instead).

## Problem
Aisha, finance manager at Vento Homes, gets a bank alert for ₦3,000,000 with the narration "ADAEZE OKONK A14". She opens the Excel sheet of 300 buyers, finds Adaeze's row, works out which instalment it covers, types a receipt in Word and sends it on WhatsApp. Grace in sales doesn't know the deposit landed, so the offer chases a buyer who has paid, while another buyer whose deposit never came still holds a unit. Each buyer's schedule was typed by hand, so the 24th instalment is off by a few naira and nobody can say why. Diaspora buyers pay pounds into the domiciliary account and the naira value is guessed at month end. When a buyer asks "what do I owe?", it takes a day. Vento Real Estate needs every subscription to get a correct schedule the moment it's sold, every naira or pound recorded once against the right instalment in under 20 seconds, the buyer's receipt sent at once, and the sale moving on by itself when the deposit lands.

## Persona and job
| Who | Job | How often |
|---|---|---|
| **Finance officer** (Tunde Ola, `finance`) | Record receipts from bank alerts, tellers and domiciliary credits; send receipts; reverse mistakes | Many times a day, desktop; sometimes a phone |
| **Finance manager** (Aisha Bello, `finance`) | Keep collection accounts, approve reversals and reschedules, watch what's overdue, confirm balances before reminders go out | Daily |
| **Sales manager** (Grace Umeh, `sales`) | Offer a plan and show the schedule during a sale; see who has paid; chase overdue buyers; request reschedules | Daily, phone and desktop |
| **MD** (Olumide Bankole, owner) | Decide the plans the company offers; see collections and arrears | Plans rarely; numbers daily |
| **Compliance reviewer** (Ngozi Adeyemi, `land_legal` with Compliance edit) | Clear large cash receipts held for AML review | Occasionally |
| **Buyer** (Adaeze, Chidi) | Know what's due, when, and where to pay; get a receipt | Monthly; receives messages, no sign-in in this brick |

## Success looks like
- **A schedule is never typed.** Every subscription gets its deposit and instalments from a template in the same transaction that creates it, and the instalments always add up to the contract total to the kobo or cent (property test over 10,000 random prices, tenures and deposits).
- **The plan step shows the schedule instantly**: the preview is worked out in the browser by the same shared function the server uses, under 50 ms on a mid-range phone, no network round trip per keystroke.
- **Record a receipt in under 20 seconds, 2 clicks from the subscription** (3 from ⌘K), with the allocation shown before confirming.
- **The sale moves itself.** When a receipt pays the deposit (and KYC is verified), the subscription is `active` in the same transaction; no one tells sales.
- **No double counting:** two people recording receipts on one subscription at once both land, allocated in order (concurrent API test); a duplicate bank reference is warned about.
- **No reversal on one person's say-so:** reversing needs a second person, the recorder can't approve it, and there's no way to turn the rule off (API tests).
- **The buyer hears at once:** the receipt email with the PDF goes within a minute of recording (Share on a phone).
- **Home stays light:** nothing new in Home's entry chunk beyond lazy references; every page, sheet and PDF here is its own chunk.
- Usable at **375 px**, WCAG 2.2 AA in light and dark.

## Slices
Each slice is useful on its own and ships behind the flag shown. Slices 1–2 must be released together with Sales slice 3: a subscription only becomes `active` when the deposit is paid, so selling without recording money leaves every new sale stuck at `offered` until it lapses.

| Slice | Contents | Release | Ships with | Builds (SCREENS rows) |
|---|---|---|---|---|
| **1 · Plans and schedules** (`sales`) | Payment plan templates (Settings → Payment plans); `planTemplates.forProject`; the schedule worked out (deposit, instalments, charges, due dates, rounding, currency); `schedules.preview` (shared function, also on the server); `schedules.create` in Sales' create transaction; the deposit due date following the offer; `schedules.onSubscriptionEnded` (lapse voids unpaid rows); `subscriptionMoney` read model (nothing received yet, so all zeros, with due and overdue from dates); the **Payment plan** card on the subscription; the schedule annexed to the letter of offer. J-FIN-09 (plans part), J-SAL-03 plan step. | R1 | Sales slice 3 (built first: Sales slice 3 calls it) | Payment plans settings · Template sheet · Payment plan card on subscription detail · Schedule annex on the letter of offer |
| **2 · Record receipts** (`finance`) | Collection accounts per company (Finance → Bank accounts) and `paymentInstructions`; **Record receipt** against one subscription (NGN, or the plan's own foreign currency with the FX rate, source and date); allocation oldest due first; part payments, part deposits, prepayment, credit; `sales.onMoneyChanged`; receipt `RCT-0001` PDF, email and **Share**; Receipts list and receipt detail; **Reverse receipt** with approval; large cash **held for AML review** and **Clear**; duplicate-reference warning; the ledger seam; Finance home tiles; ⌘K. J-FIN-01, J-FIN-04, J-FIN-05, J-FIN-09 (accounts). | R1 | Sales slice 3 (same release) | Bank accounts · Collection account sheet · Record receipt · Receipts list · Receipt detail · Reverse receipt · Clear held receipt · Receipt PDF and email · Payments on subscription detail |
| **3 · Opening positions** (`finance` with `platform.import`) | `openingPositions.import` for Sales' sales register: paid to date, as at a date, allocated oldest first as one "Paid before Vento Real Estate" line; Undo with the import. J-ONB-03 (money part). | R1 | Sales slice 5 | (inside Sales' import) |
| **4 · Overdue, ageing and reminders** (`finance`) | Ageing buckets on the read model; reminder and overdue wording; **automatic reminders** on a fixed schedule by email (WhatsApp when `platform.whatsapp` ships), one switch, off until finance turns it on; promise-to-pay pause; manual reminders for Sales' **Send reminder**; **statement of account** PDF and email; MD and Finance home numbers. J-SAL-04 (money part). | R1 | Sales slice 7 | Payment plans settings (reminders) · Statement of account PDF · Reminder and overdue emails |
| **5 · Refund quote and refunds** (`finance`) | Refund terms per project (two deductions with their clauses, on Sales' letter terms sheet); `refunds.quote`; refund due recorded when Sales' ending is approved; **Record refund payment** (part or full); ledger seam. J-SAL-06 (money part). | R1 | Sales slice 7 | Letter terms sheet (refund terms) · Record refund payment sheet · refund on Cancel sheet |
| **6 · Reschedule** (`finance`, approval in `sales`) | **Reschedule plan**: the unpaid balance spread over new months from a new date; paid rows never change; old schedule kept; approval *Reschedule a payment plan*; buyer emailed the new schedule. J-SAL-05. | R1 | after slice 4 | Reschedule plan sheet · Approval detail |
| **7 · Paystack** (`finance.paystack`) | Each company connects its Paystack; a dedicated virtual account per buyer per company; webhook → verify → receipt allocated as in slice 2; unmatched receipts queue; card payment link. J-FIN-02. Feeds the buyer portal's **Pay now**. | R1 | own release | Integrations (Paystack) · Unmatched receipts queue · virtual account on letters and reminders |
| **8 · Bank statement import** (`finance.bank_import`) | Upload a bank's CSV or Excel export per collection account; exact-match rules (reference contains a SUB number, or a known virtual account, amount); confirm one by one or all exact matches; lines already recorded are linked, not doubled. J-FIN-03 (no AI). | R1 | own release | Bank statement import and matching |
| **9 · Cross-currency receipts** (`finance`) | A naira payment on a pound plan (and the reverse): cross rate via NGN, shown; FX difference handed to the ledger. J-FIN-04 "watch for". | **R2** | – | Record receipt (currency picker) |
| Later (not planned here) | Construction-linked plans (`sales.construction_linked_plans`, R2, with J-PRJ-04); late-payment penalties and waivers; reminder schedule settings and SMS (R2); WhatsApp receipt image (`platform.whatsapp`); quarterly or custom-row plans (the PlanBuilder board); AI payment matching (add-on) | R2 or later | – | – |

## How it works

### Payment plan template (slice 1, questions 3–4)
The plans a company offers, kept in **Settings → Payment plans**, organization-wide. Each template:
- **Name** ("24 months"), unique among live templates, 2–40 characters.
- **Deposit at least** (%, 1–100, up to 2 decimals). Sales may take a higher deposit, never a lower one. 100% with 0 months is an **outright** plan; there's no separate kind.
- **Months, up to** (0–120). Sales may pick fewer months, never more. 0 only with a 100% deposit.
- **Price change** (%, −20 to +30, default 0; question 4): "Outright · 5% off", "24 months · +12%".
- **Projects:** all projects (default) or chosen ones.
- **Default:** exactly one live template is the default; the plan step selects it when it's offered on the project, otherwise the first offered template by name.
- **Retire** hides a template from new sales and keeps it on the subscriptions that used it, with Undo; **Restore** brings it back. A template that no subscription used can be **deleted**. Never a hard delete once used.
- **Editing never changes an existing subscription**: a subscription copies the template's values when it's created (Sales records "plan template and its chosen values"). The list shows "In use · 33".
- Monthly instalments only in Release 1. Up to 20 live templates.
- Changed by **Owner and Admin** (Settings edit with every company), like Sales settings; no approval (question 3). Everyone with Sales view sees the list read-only.
- A new organization gets four templates when `sales` first becomes available to it: **Outright** (100%, 0 months), **6 months** (40%), **12 months** (30%, default), **24 months** (30%), all at 0% price change. They can be edited, retired or deleted like any other.

### The schedule (slice 1, questions 5–7)
Worked out by one shared pure function (`packages/shared`, decimal library, no floats), used by the preview in the browser and by `schedules.create` on the server, which never trusts the browser's rows.

**Inputs** (from Sales' subscription): contract price in the plan's currency, currency, the NGN rate for foreign plans (display only), charges (name, amount in the currency, *with the deposit* or *with the last instalment*), template, deposit (% or amount), months, first instalment date, deposit due date (= the offer's **valid until**).

**Rows**, in this order:
1. **Deposit**: contract price × deposit %, rounded half away from zero to the kobo or cent (the same as half up, as a deposit is never negative). Due on the deposit due date. With a 100% deposit it's labelled **Full payment**.
2. **Charges due with the deposit** ("Legal fee"), each its own row, same date.
3. **Instalments 1…N**: the remainder (contract price − deposit) over N months. Each instalment is the remainder ÷ N **rounded up to the whole naira, pound, dollar or euro**; the **last instalment takes what's left**, so it's slightly smaller ("short last instalment") and the total is exact. Due on the first instalment date, then the same day each month; a day the month doesn't have becomes its last day (31 Jan → 28 Feb → 31 Mar: the day is kept from the first date, never drifts).
4. **Charges due with the last instalment**, each its own row on the last instalment's date (with the deposit's date for an outright plan).

**Rules**
- **Deposit**: at least the template's %, at most 100%; typed as % or amount (the other is shown). "Deposit must be at least 30% (₦25,500,000.00)."
- **Months**: 1 to the template's maximum (0 for outright). With a 100% deposit, no instalments: "Paid in full with the deposit."
- **First instalment date**: after the deposit due date and within 12 months of it; default one month after the deposit due date. "The first instalment must be after the deposit date, 14 Dec 2026."
- Rounding up must leave the last instalment above zero, which holds whenever the remainder is at least months² whole units (₦576 for 24 months), so only absurdly small remainders are refused: "24 instalments are too small to round. Use fewer months."
- **Weekends and public holidays never move a due date** (question 7). Transfers clear every day in Nigeria and abroad; one fixed date per row is what the letter, the reminders and the buyer all quote.
- **Due dates are `date`** (no time); "today" is Lagos.
- **Currency**: the schedule is in the plan's currency, fixed (Sales' rule). Foreign plans show the NGN equivalent beside each row at the subscription's rate, display only, muted: "≈ ₦4,802,000 at ₦1,960/£, CBN".
- Every row stores: subscription, version, number, kind (`deposit`, `instalment`, `charge`), label, due date, amount, currency. Rows are never edited: a reschedule (slice 6) makes a new version; an ended sale voids unpaid rows.

**Worked example** (golden thread). Adaeze, A-14, ₦85,000,000, 24 months, 30% deposit, legal fee 5% with the deposit, created 7 Dec 2026, offer valid until 14 Dec 2026:
| Row | Due | Amount |
|---|---|---|
| Deposit | 14 Dec 2026 | ₦25,500,000.00 |
| Legal fee | 14 Dec 2026 | ₦4,250,000.00 |
| Instalments 1–23 | 14 Jan 2027 … 14 Nov 2028 | ₦2,479,167.00 each (₦57,020,841.00) |
| Instalment 24 | 14 Dec 2028 | ₦2,479,159.00 |
| **Total** | | **₦89,250,000.00** |

Chidi, Parkview B-02, £42,000.00, 12 months, 30%: deposit £12,600.00, twelve instalments of £2,450.00 (no rounding needed), each "≈ ₦4,802,000 at ₦1,960/£, CBN".

**Deposit due date follows the offer** (question 13). While the subscription is `offered`, Sales' **Extend offer** moves the deposit row's due date (and charges due with it) to the new offer date in the same transaction. Sales refuses an extension on or after the first instalment's date: "The first instalment is due on 14 Jan 2027. Extend the offer to an earlier date."

### Instalment status (slice 1)
Worked out on read from the row, its allocations and today (Lagos), never stored:
| Status | When | Badge |
|---|---|---|
| `upcoming` | Unpaid, due more than 7 days from today | slate "Upcoming" |
| `due` | Unpaid or part paid, due within 7 days or today | amber "Due 14 Jan" / "Due today" |
| `partially_paid` | Part paid, not yet due | amber "₦1,000,000 of ₦2,479,167 paid" |
| `paid` | Fully allocated | emerald "Paid 12 Jan" |
| `overdue` | Not fully paid and the due date is before today | rose "12 days overdue" (with "₦1,000,000 paid" when part paid) |
| `void` | The sale ended or the row was replaced by a reschedule | slate "Void", struck through |

There's **no grace period** (question 7): a row is overdue the day after its due date, as the buyer's letter says. Reminders (slice 4) carry the tact.

### The money read model (slice 1, question 5)
`subscriptionMoney(tx, subscriptionIds)`: one batched query, the only way Sales, Home, the grid, Reports and later the buyer portal read money. Per subscription, in the plan's currency:
- **Contract total** = sum of live rows (price after any plan price change, plus charges).
- **Received** = everything allocated from receipts that aren't reversed (held cash counts; see receipts), plus any opening position.
- **Balance** = contract total − received. **Credit** = receipts not allocated (paid beyond the total).
- **% paid** = received ÷ contract total, **rounded down** to a whole per cent ("49%" never shows as 50%), 100% only when fully paid.
- **Deposit paid** = the deposit row (or full payment row) is fully paid. Charges due with it don't hold up the sale (question 5).
- **Next due**: the earliest unpaid row's date and what's left on it.
- **Overdue**: amount (sum unpaid on overdue rows), oldest overdue due date, days since it, bucket (1–30, 31–60, 61–90, 90+), or none.
- **Fully paid** = balance is zero.
- Until slice 2 ships it reports nothing received, as Sales' spec expects.

### Collection accounts and payment instructions (slice 2)
A **collection account** is a bank account a company receives buyers' money into: bank (from a fixed list of Nigerian banks, or typed for a bank abroad), account name, account number (10 digits for a Nigerian account), currency (NGN, USD, GBP, EUR), and **Show on letters and reminders** (on by default). Kept on **Finance → Bank accounts** by people with Finance edit in that company. Archived, never deleted. (Balances arrive with the ledger.)
- `paymentInstructions(subscription)` returns the subscription's company's shown accounts in the plan's currency (the first is the one the letter leads with), and the transfer narration: "Use SUB-0142 as the narration." Once slice 7 is on, the buyer's virtual account comes first. *Changed 1 Jan 2027 (three ways to get paid B1, decisions 0091 and 0096): the bank accounts come first and the buyer's own account follows; the narration is "Payment reference: SUB0142G. Put it in the narration, so we can find your payment." with the amount to send.*
- With no account in that currency the letter keeps Sales' words: "Payment details will follow from our finance team." A Finance home item says so: "No GBP account for Parkview Residences SPV Ltd. Chidi Eze's letter has no payment details." → **Add account**.

### Receipt (slice 2, questions 8–11)
Money a buyer paid, recorded once against **one subscription**. Numbered `RCT-0001` per organization.
- **Fields**: subscription (search by buyer, phone, unit or SUB number; filled when opened from one), **amount** (in the plan's currency, fixed in Release 1), **received on** (today by default; not in the future; not before the subscription was created), **method** (`bank_transfer` default for NGN, `foreign_transfer` default for a foreign plan, `pos`, `cash`, `cheque`; `card` only from Paystack), **into account** (the subscription company's accounts in that currency; the last one used is remembered on the device), **reference** (bank narration, teller or POS slip number), **note** (More options), **Email the receipt to {email}** (on when the buyer has an email).
- **Cheques are recorded once they've cleared** ("Record cheques once the bank has cleared them."), so a recorded receipt is cleared money (Sales' commissions later rely on this).
- **Foreign currency** (a plan in GBP, USD or EUR): the receipt is in that currency; the **NGN equivalent** uses Finance's CBN rate for the received-on date (the last published rate before it, labelled, on a weekend), or a rate typed with its source (`cbn_official`, `bank`, `manual`) and date while Finance has no rates. Changing the rate asks **Why?** and tags it "Edited", with "differs from CBN by 2.1%" when there is a CBN rate. Allocation is in the plan's currency, so it's exact; the NGN figure is for the ledger and Reports.
- **A different currency from the plan** is refused in Release 1 (question 11): "Chidi Eze's plan is in GBP. Record the GBP amount; naira payments on GBP plans come later."
- **Allocation, one rule** (question 8): to the oldest due unpaid row first; on the same date, deposit, then charges, then instalments by number. Shown before confirming: "₦3,000,000 received: ₦2,479,167 to instalment 3 (paid), ₦520,833 to instalment 4 (₦1,958,334 left)." No manual split.
- **Part payments** leave a row part paid. A **part deposit** keeps the subscription `offered` (Sales: it won't lapse). **Paying ahead** simply pays later rows.
- **More than the balance**: the extra is **credit** on the subscription, shown before confirming: "₦500,000.00 is more than the balance. It will be kept as credit." Refunding credit is slice 5.
- **Subscription status**: `offered`, `active` and `completed` take receipts. `lapsed`, `cancelled` and `defaulted` don't: "SUB-0142 lapsed on 15 Dec 2026. Ask sales to start a new subscription, then record the money there."
- **Same company only**: the account picker offers only the subscription company's accounts (intercompany receipts are R3).
- **Duplicate reference**: the same reference and amount on any receipt in the company in the last 90 days warns, never blocks: "RCT-0031 has the same reference and amount, recorded 5 Jan 2027." → **Record anyway** / **Open RCT-0031**.
- **Large cash** (question 10): method `cash` at or above the statutory limit for the payer's kind (`aml.cash_limit_individual`, `aml.cash_limit_company`, by the buyer contact's kind, in NGN at the receipt's rate) is recorded **held for AML review**: the money is allocated and counts on the buyer's balance at once (so the sale isn't punished for the bank's cash), but no receipt PDF or email goes out until someone with Compliance edit who didn't record it **Clears** it with a note. If the review finds a problem, the receipt is **reversed** (approval) and the money returned outside Vento Real Estate. Rules are statutory data, unverified until compliance confirms them.
- **Same-day cash adding up to the limit (structuring; owner, 13 Dec 2026):** with the subscription locked, the buyer's cash receipts that aren't reversed and were received on the same Lagos date are added up in naira (`amountNgn`), this one included. If the total reaches the limit for the buyer's kind (the dated rule for that day), this receipt is held the same way, with the reason "Same-day cash adds up to the limit". Held money still counts on the balance. One buyer's cash is recorded one at a time across all their sales (a lock on the buyer), so two receipts at the same moment can't both slip under the limit.
- **Foreign cash and the rate (owner, 13 Dec 2026):** foreign cash is measured against the limit at the **higher** of the rate typed and the sale's own rate, so a low rate can't slip cash under it. Foreign cash whose rate is more than the FX tolerance (Sales setting, default 5%) off the sale's rate is held with the reason "The rate is far from the sale's rate". The receipt keeps the rate typed and its naira.
- **Hold reasons** are kept on the receipt: *Cash at or above the limit*, *Same-day cash adds up to the limit*, *The rate is far from the sale's rate*.
- **Accepted limit:** separation of duties is per account. One person with two staff accounts (one recording, one approving or clearing) could reverse or clear their own receipt; Vento Real Estate can't tell two accounts belong to one person. Owners keep one account per person, and the audit trail shows both names.
- **On save**, in one transaction: the receipt, its allocations, the audit event, `sales.onMoneyChanged(tx, [subscription])` (Sales moves `offered → active` and `active → completed`), and the ledger seam. After commit: the PDF is drawn from a snapshot (0037) and emailed with "Thank you, Adaeze. We received ₦29,750,000.00 on 12 Dec 2026 for Unit A-14…".
- **Concurrency**: allocation runs under a lock on the subscription. If the preview no longer matches when saving: "SUB-0142 changed while you were recording. Check the allocation and record again." Input stays.
- Receipts are never edited. A wrong one is reversed and recorded again.

### Reversal (slice 2, question 9)
**Reverse receipt** (Finance edit) → reason (*Recorded twice*, *Wrong subscription*, *Wrong amount*, *Payment recalled by the bank*, *AML review*, *Other*) and **Why?** → **Send for approval**. Approval *Reverse a receipt* (`whenNoRule: refuse`; default rule Finance or Owner, so a company with one finance person can still reverse what they recorded; the person who recorded it can't approve; nobody else → refused). On the last approval, in one transaction: the receipt is `reversed` with the reversal record (who, when, approvers, reason), its allocations stop counting (never deleted), rows' statuses follow, `sales.onMoneyChanged` runs (Sales never moves a subscription back; it shows "Deposit no longer covered on SUB-0142"), and the ledger seam posts the reversal. The PDF shows "Reversed on 9 Jan 2027". The buyer isn't emailed (finance explains it). Reversing one receipt never moves another receipt's money.

### Opening position (slice 3)
Sales' sales register import passes **paid to date** and its **as-at date** per imported subscription. Payments stores it as one line, **Paid before Vento Real Estate** (no number, no PDF, no email, no ledger posting; opening balances are the ledger's), allocated oldest first like a receipt. It shows on the subscription's Payments list and the statement as "Paid before 1 Dec 2026 · ₦40,000,000.00". It's removed only by the import's Undo, which Sales already refuses once a receipt depends on the subscription.

### Overdue, ageing and reminders (slice 4, question 14)
- **Ageing** is the read model's overdue fields; Sales' Overdue buyers list and the MD's arrears read it.
- **Automatic reminders**, one per subscription per day at most, by email (and WhatsApp template when `platform.whatsapp` is available), to the buyer only, at 08:00 Lagos: **3 days before** a due date, **on the day**, and **7 and 30 days after** while it's unpaid. One message covers every row due or overdue on that subscription.
- **Off for every organization until someone with Finance edit turns it on** (Settings → Payment plans → *Automatic reminders*), with the confirm: "Buyers will see these balances. Check imported balances first." Turning it off is immediate, audited.
- Skipped when: the row is paid; the subscription isn't `active` (offered sales are Sales' own chase); a **promise-to-pay** date from Sales' Log call is today or later; the buyer has no email (counted: "3 buyers have no email").
- **Manual reminders** (Sales' Send reminder) use the same wording and the same payment instructions.
- **Statement of account**: PDF on the company's letterhead: buyer, unit, contract total, every schedule row with what's paid, every receipt, balance and overdue as at today. **Download**, **Email to buyer**, **Share**, from the subscription (Sales view and Finance view).
- No late-payment penalties or interest in Release 1.

### Refund quote and refunds (slice 5, question 15)
- **Refund terms** per project, on Sales' **Letter terms** sheet: *On cancellation, keep* (% of what was received) with its clause ("9.1"), and *On default, keep* (%) with its clause ("9.2"). Defaults 0% until set, and the cancel sheet says so: "No refund terms for Lekki Pearl. The full amount received would be refunded."
- `refunds.quote(subscription, effectiveOn)` returns: received (receipts plus opening position plus credit), the deduction ("Clause 9.2: 15% kept · ₦4,200,000.00"), refund due, currency (the plan's). Sales' cancel sheet may **Change deduction** with a reason; the approval shows both figures.
- On Sales' last approval, `schedules.onSubscriptionEnded(tx, subscription, kind)` voids unpaid rows and records the **refund due** from the approved quote.
- **Record refund payment** (Finance create): amount (up to what's still due), paid on, from account, reference. Part payments over time; "₦23,800,000.00 refund due · ₦10,000,000.00 paid". The refund is in the plan's currency. Ledger seam. Credit on a live subscription is refunded the same way.

### Reschedule (slice 6, question 16)
Detailed in its own spec, [Reschedule a payment plan](reschedule-a-payment-plan.md) (approved 20 Dec 2026), which corrects this section's figures and replaces its part-paid rule (the part-paid row is split, not left void) and its no-rule setting (refused).

From an `active` subscription: **Reschedule plan** (Sales edit) → the **unpaid balance** (including any part-paid row's remainder) over **new months** (1–60) from a **next due date** (today or later), with the same rounding rule. Old on the left, new on the right; the balance is the same on both ("Balance stays ₦59,500,000.00"). Reason and **Why?** → **Send for approval**: *Reschedule a payment plan* (default Finance; maker excluded; refused with no rule, owner 20 Dec 2026). On approval: unpaid rows become `void`, a part-paid row is split with its paid part kept as a paid row (0054), the new rows sit beside the paid ones under a reschedule record (0053), the earlier schedule is kept in history, the buyer is emailed the new schedule, `sales.onMoneyChanged` runs. A subscription with a pending reschedule can't take another. Paid rows never change. No penalties or waivers in Release 1.

### Later slices, in short
- **Paystack (slice 7):** each company connects its own Paystack account (keys encrypted, never shown again); a dedicated virtual account per buyer per company, printed on letters and reminders; each verified `charge.success` becomes a receipt allocated across that buyer's subscriptions in that company, oldest due first; anything uncertain goes to the **Unmatched receipts** queue; webhooks are never gated by the flag; Paystack's fee is handed to the ledger separately. Follows the `paystack` skill.
- **Bank statement import (slice 8):** exact-match rules only (SUB number or virtual account in the narration, plus amount); a person confirms; lines matching an existing receipt are linked.
- **Cross-currency (slice 9, R2):** cross rate via NGN, shown; the FX difference to the ledger.

## The seam with Sales
Payments fits Sales' [Hand-off to payments](sales-and-crm.md#hand-off-to-payments) exactly. Nothing here changes what Sales records except where an owner question says so.

| Sales' touchpoint | Payments does | Slice |
|---|---|---|
| `planTemplates.forProject(project)` | Live templates offered on the project: id, name, deposit at least, months up to, price change (question 4), default flag | 1 |
| `schedules.preview(input)` | Rows (label, kind, due date, amount in the currency and NGN) plus totals, deposit and first instalment for Sales' pinned footer, and field errors. Also exported as the shared function for the browser | 1 |
| `schedules.create(tx, subscription)` | Version 1 rows, recomputed on the server; refuses if they differ from what the flow showed ("The plan changed. Check the schedule and create again."); virtual account from slice 7 | 1 |
| `paymentInstructions(subscription)` | Accounts in the plan's currency and the narration; nothing until slice 2 | 2 |
| `refunds.quote(subscription, effectiveOn)` | Received, deduction with clause, refund due, currency | 5 |
| `schedules.onSubscriptionEnded(tx, subscription, kind)` | Lapse: voids every row. Cancel or default: voids unpaid rows and records the refund due | 1 (lapse), 5 (refund) |
| `openingPositions.import(tx, rows)` | Paid to date as at a date, allocated oldest first | 3 |
| Promise-to-pay date, reminder sends | Automatic reminders skip until the day after the date; manual sends use payments' wording | 4 |
| **Payments gives:** `subscriptionMoney(tx, ids)` | As [above](#the-money-read-model-slice-1-question-5) | 1 |
| **Payments calls:** `sales.onMoneyChanged(tx, ids)` | In every receipt, reversal, clearing, opening position and reschedule transaction | 2 |

**Seam changes** (accepted by the owner on 8 Dec 2026, questions 4, 5 and 13; Sales' [Hand-off to payments](sales-and-crm.md#hand-off-to-payments) is updated to match):
- **Deposit due date follows Extend offer**, and Extend offer can't reach the first instalment (question 13). New call `schedules.onOfferExtended(tx, subscription)`.
- **`subscriptionMoney` gains `credit`** (additive; Sales' lists can ignore it) (question 13).
- **Plan price change** (question 4): Sales records the template's price change and its amount; contract price = list price − discount ± plan price change. A new line on the price step and the letter: "24-month plan · +12% · ₦9,520,000.00".
- **"Deposit paid" means the deposit row only** and **% paid counts charges and rounds down** (question 5), which Sales' activation and allocation threshold read.

## Permissions
| Action | Needs | Default roles |
|---|---|---|
| See a subscription's schedule, money, receipts on it (list), statement; preview a schedule | `sales.view` or `finance.view`, with company access | Owner, Admin, Sales, Finance, Land & legal, PM, Facility, Viewer |
| See Payment plans settings | `sales.view` | as above |
| Add, edit, retire, delete templates; set the default | `settings.edit` and every company | Owner, Admin |
| Turn automatic reminders on or off | `finance.edit` and every company | Owner, Admin, Finance |
| Add, edit, archive collection accounts | `finance.edit` in the company | Owner, Admin, Finance |
| See Receipts list, receipt detail, Bank accounts | `finance.view` | Owner, Admin, Finance |
| Record a receipt; record a refund payment | `finance.create` in the subscription's company | Owner, Admin, Finance |
| Request a reversal | `finance.edit` | Owner, Admin, Finance |
| Approve a reversal | `finance.approve`, named in the rule, not the recorder | Owner, Admin, Finance |
| Clear a held cash receipt | `compliance.edit`, not the recorder and not the sale's agent (as for KYC) | Owner, Admin, Land & legal, Sales (another agent) |
| Download, email or share a receipt PDF | anyone who can see the receipt (Sales staff from the subscription) | – |
| Request a reschedule | `sales.edit` | Owner, Admin, Sales |
| Approve a reschedule | `sales.approve`, named in the rule, not the maker | Owner, Admin, Finance |
| Edit refund terms | `documents.edit` (with the letter terms) | Owner, Admin, Land & legal, Sales |

Company and project limits apply everywhere; another company's receipt id answers "not found". A buyer's balance shows only to people who can see the subscription, never in exports or Ask beyond that.

## Approvals
Registered with the engine (0024, 0026):
| Key | Label | Amount | Nobody else can approve | No rule matches | Default rule | Slice |
|---|---|---|---|---|---|---|
| `finance.receipt.reverse` | Reverse a receipt | The receipt in ₦ (NGN equivalent) | `refuse` | `refuse` (money changes) | Any: **Finance** | 2 |
| `sales.schedule.reschedule` | Reschedule a payment plan | The balance rescheduled, in ₦ | `refuse` | `refuse` (changed 20 Dec 2026, reschedule spec question 3) | Any: **Finance** | 6 |
- `describe` for a reversal: receipt number, buyer, unit, amount (both currencies), what it paid, the reason. Button **Approve reversal of ₦3,000,000.00**. `excluded`: the recorder ("You recorded this receipt, so someone else approves its reversal."). `execute` re-checks the receipt isn't already reversed.
- For a reschedule: buyer, unit, balance, old and new schedule side by side. Button **Approve new schedule**. `execute` re-checks no receipt landed since the request (else it expires: "A payment landed after this was asked. Ask again.").
- Recording a receipt and clearing held cash are **not** approvals (question 9): speed matters, the bank is the evidence, and a reversal always needs two people.

## User flows
**Set up plans and accounts (J-FIN-09, slices 1–2): once, under 3 minutes**
1. Settings → **Payment plans**: four starter templates are there. Olumide opens **24 months** (1), sets *Price change* if used, **Save** (2). Toast "24 months saved. New subscriptions use it; existing ones don't change."
2. Aisha: Finance → **Bank accounts** → **Add account** (1) → company, bank, account name, number, currency → **Save account** (2). Toast "Wema Bank ··6789 added to Victoria Gardens Dev. Ltd".

**Plan step in a new subscription (J-SAL-03 step 4, slice 1): 1 click**
Template (default selected) → deposit and months pre-filled from it, first instalment pre-filled → the schedule appears under it as each value changes ("Deposit ₦25,500,000.00 · 14 Dec 2026", "24 × ₦2,479,167.00 from 14 Jan 2027 · last ₦2,479,159.00", "Legal fee ₦4,250,000.00 · with the deposit", **Show all 26 rows**) → **Next** (1).

**Record a receipt (J-FIN-01, slice 2): 2 clicks from the subscription, 3 from ⌘K, under 20 seconds**
1. Subscription → **Record receipt** (1), or ⌘K "Record receipt" (1) → pick the subscription by buyer, unit or SUB (2).
2. Type the amount; date is today, method and account are pre-filled; type the reference. The allocation preview updates as you type.
3. **Record ₦29,750,000.00 receipt** (2 or 3). Toast "RCT-0031 recorded · emailed to Adaeze" with **Share**. The subscription shows "Deposit received"; if KYC is verified, it's Active.

**Reverse a receipt (J-FIN-05, slice 2): 2 clicks, then the approver's 2**
Receipt → **Reverse receipt** (1) → reason, **Why?** → **Send for approval** (2). Aisha approves from Approvals.

**Clear held cash (slice 2): 2 clicks**
Receipt "Held for AML review" → **Clear** (1) → note → **Clear and send receipt** (2).

**Reschedule (J-SAL-05, slice 6): 3 clicks**
Subscription ⋯ **Reschedule plan** (1) → months, next due date, reason → **Send for approval** (2) → **Why?** → **Send for approval** (3).

**Record a refund payment (J-SAL-06 step 3, slice 5): 2 clicks**
Subscription "Refund due ₦23,800,000.00" → **Record refund payment** (1) → amount, date, account, reference → **Record ₦23,800,000.00 refund** (2).

## Acceptance criteria
**Plans and schedules (slice 1)**
- **Given** a new organization with `sales`, **then** it has Outright, 6, 12 (default) and 24 months templates; **given** Owner or Admin with every company, **when** they edit one, **then** it saves, `sales.plan_template.updated` is audited with before → after, and no existing subscription's rows change.
- **Given** a member without Settings edit, **then** the page is read-only and the procedures refuse ("Only owners and admins change payment plans.").
- **Given** a template in use, **when** someone deletes it, **then** it's refused with "24 months is used by 33 subscriptions. Retire it instead."; **given** the default, **when** retired, **then** "Pick another default first."
- **Given** a deposit below the template's minimum, **then** "Deposit must be at least 30% (₦25,500,000.00)."; above 100%, "The deposit can't be more than the price."
- **Given** ₦85,000,000, 30%, 24 months, **then** 23 instalments of ₦2,479,167.00 and a last of ₦2,479,159.00; the rows sum to the contract total exactly (property test: 10,000 random prices up to 10,000,000,000, deposits, 1–120 months, NGN and GBP, every total exact, every regular instalment equal, last ≤ regular and > 0, and the refusal exactly when the last would be ≤ 0).
- **Given** a first date of 31 Jan 2027, **then** the next due dates are 28 Feb, 31 Mar, 30 Apr 2027; **given** a due date on a Sunday or 1 Oct, **then** it stays.
- **Given** a first instalment on or before the deposit date, **then** "The first instalment must be after the deposit date, 14 Dec 2026."
- **Given** a 100% deposit, **then** one row "Full payment" and the charges; "Paid in full with the deposit."
- **Given** a GBP plan, **then** every row is in GBP with "≈ ₦…" beside it at the subscription's rate; no row is converted again later.
- **Given** the browser preview and the server's rows differ (a stale template), **when** Sales creates, **then** "The plan changed. Check the schedule and create again." and the input stays.
- **Given** Sales' create transaction, **then** version 1 rows exist in it; **given** a lapse, **then** every row is `void` in Sales' transaction.
- **Given** an offered subscription whose offer is extended (question 13), **then** the deposit row's date moves in the same transaction; **given** an extension to or past the first instalment's date, **then** it's refused.
- **Given** any status, **then** it's worked out on read with Lagos "today" (no job), the same in SQL and TS (parity test).
- **Given** another organization's subscription id, **then** "not found".

**Receipts (slice 2)**
- **Given** Finance create, **when** I record ₦29,750,000.00 on Adaeze's offered SUB-0142 with KYC verified, **then** in one transaction: RCT-0031, allocations (₦25,500,000 deposit paid, ₦4,250,000 legal fee paid), audit `finance.receipt.recorded`, `sales.onMoneyChanged` moves it to `active` and A-14 to `subscribed`; after commit the PDF is emailed.
- **Given** ₦10,000,000 on that offer, **then** the deposit is part paid, the subscription stays `offered`, and it won't lapse (Sales).
- **Given** a payment above the balance, **then** the extra is credit, shown before confirming and on the subscription.
- **Given** a GBP plan, **then** the amount is GBP; the rate is Finance's CBN rate for the date (or the last before it, labelled "CBN · Fri 8 Jan 2027"), or typed with its source and date; an edited rate needs **Why?** and shows "Edited"; amount, currency, rate, source, rate date and NGN equivalent are stored.
- **Given** a currency other than the plan's, **then** it's refused with the Release 1 message.
- **Given** a future date or one before the subscription was created, **then** "Pick today or an earlier date." / "That date is before SUB-0142 was created (7 Dec 2026)."
- **Given** a lapsed, cancelled or defaulted subscription, **then** refused with the status and the next step.
- **Given** the same reference and amount within 90 days in the company, **then** the warning names the other receipt; **Record anyway** proceeds and audits it.
- **Given** two receipts on one subscription at the same moment, **then** both save, allocated in commit order, sums exact (concurrent API test).
- **Given** method cash at or above the limit for the buyer's kind, **then** the receipt is `held`, allocated, counted, with no PDF or email; **Clear** by someone with Compliance edit who didn't record it issues and emails the PDF; the recorder gets "You recorded this receipt, so someone else clears it."
- **Given** a reversal request, **then** nothing changes until the last approval; with no rule for the company, it's refused before saving ("Reversing a receipt needs an approval rule for Victoria Gardens Dev. Ltd. Ask an owner to add one in Approval rules."); the recorder can't approve.
- **Given** the last approval, **then** the receipt is `reversed`, allocations stop counting, rows' statuses follow, Sales is told, nothing is deleted, and other receipts keep their allocations.
- **Given** a receipt into an account of another company, **then** the API refuses it (the picker never offers it).
- **Given** a failed email, **then** "The receipt wasn't emailed. Share it or try again." and the receipt stands.
- **Given** a Sales member, **then** they see the subscription's receipts and can share the PDF, but not the Receipts list or Bank accounts.
- **Given** an amount as a string, **then** it's `numeric(14,2)` with its currency, computed with the decimal library; no `number` touches money (review and a lint rule).

**Opening positions (slice 3)**
- **Given** an imported row with paid to date ₦40,000,000 as at 1 Dec 2026, **then** one "Paid before Vento Real Estate" line allocated oldest first, no number, PDF, email or ledger posting; the import's Undo removes it.

**Overdue and reminders (slice 4)**
- **Given** a row due yesterday and unpaid, **then** it's overdue "1 day overdue" in bucket 1–30; the subscription's oldest overdue sets its bucket.
- **Given** automatic reminders off, **then** nothing is sent automatically; **given** on, **then** each active subscription gets at most one message a day on the schedule, skipping paid rows, promises to pay, and buyers without an email.
- **Given** a buyer abroad, **then** the reminder is in the plan's currency with the account for that currency.
- **Given** a statement request, **then** the PDF lists every row, receipt and the balance as at today on the company's letterhead.

**Refunds (slice 5)**
- **Given** refund terms 15% on default (clause 9.2) and ₦28,000,000 received, **then** the quote reads "Received ₦28,000,000.00 · clause 9.2: 15% kept ₦4,200,000.00 · refund due ₦23,800,000.00".
- **Given** Sales' last approval, **then** unpaid rows are void and the refund due is recorded in that transaction; **given** a refund payment above what's left, **then** "Only ₦13,800,000.00 is still due."

**Reschedule (slice 6)**
- **Given** an active subscription with ₦59,500,000 unpaid, **when** rescheduled over 10 months, **then** the new rows sum to ₦59,500,000.00 exactly, paid rows are untouched, the request waits for Finance, and on approval the old rows are void and the buyer is emailed.
- **Given** a receipt lands while the request waits, **then** the request expires with the reason.

**Everywhere**
- **Given** `finance` isn't available, **then** Record receipt, Receipts, Bank accounts and their ⌘K entries are absent and procedures answer "not found"; the plan card still shows the schedule (`sales`).
- **Given** 375 px, **then** Record receipt is full screen with a sticky confirm, numbers open the decimal keypad, and the schedule shows as cards.

## Behind the scenes
- **Tables** (organization-scoped, composite keys, UUID v7, `createdAt`/`updatedAt`): `payment_plan_templates` (+ `payment_plan_template_projects`), `schedule_rows` (subscription, version, number, kind, label, due date, amount, currency, `voidedAt`), `collection_accounts`, `receipts` (company, subscription, contact, number, received on, amount, currency, FX rate, source, rate date, edited reason, NGN equivalent, method, account, reference, note, status `recorded | held | reversed`, cleared by/at/note, kind `receipt | opening`), `receipt_allocations` (append-only), `receipt_reversals`, `refunds`, `refund_payments`, `reminders_sent`, `payment_settings` (automatic reminders on, by, at). Refund terms extend Sales' `project_letter_terms`.
- **Ledger seam (named only):** `ledger.post(tx, { source, id })` for a receipt, a reversal, a refund payment and (slice 7) a Paystack fee, called in the same transaction. Each record carries company, account, date, amount, currency, rate and NGN equivalent so the ledger can post without asking again. The ledger is Finance's own spec; until it ships, the call does nothing (question 12).
- **Statutory rules** (Vento-wide, unverified until compliance confirms): `aml.cash_limit_individual` ₦5,000,000 and `aml.cash_limit_company` ₦10,000,000, from 12 May 2022, source *Money Laundering (Prevention and Prohibition) Act 2022, s.2(1)*. Not constants. Payments holds `cash` receipts at or above them.
- **Product settings** (not statutory): templates, the reminder schedule (fixed in Release 1), automatic reminders on or off.
- **Jobs:** reminders daily at 08:00 Lagos (slice 4), idempotent per subscription per day. Statuses and ageing need no job.
- **File purposes** (0025): generated-only `receipt_pdf`, `statement_pdf`. Both, and the receipt, reminder and statement emails, use the company's **branding** (logo, colour, contact details) from Sales slice 3, with its default when none is set.
- **Audit:** `sales.plan_template.created`, `.updated`, `.retired`, `.restored`, `.deleted`, `.default_set`; `sales.schedule.created`, `.voided`, `.deposit_moved`, `.reschedule_requested`, `.rescheduled`; `finance.collection_account.created`, `.updated`, `.archived`; `finance.receipt.recorded`, `.held`, `.cleared`, `.duplicate_overridden`, `.reversal_requested`, `.reversed`, `.emailed`; `finance.opening_position.imported`, `.undone`; `finance.reminders.turned_on`, `.turned_off`; `finance.reminder.sent`; `finance.statement.issued`; `finance.refund.due_recorded`, `.payment_recorded`. Never a buyer's email or phone as a value.
- **Email:** receipt (PDF attached), statement, reminder, overdue, new schedule; from the company's name; amount and date in the first line.
- **⌘K:** "Record receipt", "Go to Receipts", "Go to Bank accounts", "Go to Payment plans"; receipts by number (up to 5, on the server).
- **Setup checklist** (slice 2): "Add the accounts buyers pay into" for owners and admins while `finance` is available, done once a collection account exists.
- **Performance:** the schedule function is small and shared; Record receipt, Receipts, receipt detail and PDFs are route or sheet chunks.
- **No AI.** AI payment matching extends slice 8 as the add-on.

## Role homes
| Home | Adds | Slice |
|---|---|---|
| **Finance** tile 1 | **Received this month**: ₦ and count ("₦184m · 23 receipts"), foreign shown at NGN equivalent | 2 |
| **Finance** tile 2 | **Held for AML review**: count and ₦ | 2 |
| **Finance** tile 3 | **Overdue**: ₦ and buyers | 4 |
| **Finance** queue | "No GBP account for Parkview Residences SPV Ltd" → **Add account** · "Cash receipt held · RCT-0040 · ₦6,000,000" → **Open receipt** (Compliance edit) · "Refund due · SUB-0098 · ₦23,800,000" → **Record refund payment** · reversals and reschedules waiting (from the engine) | 2, 5, 6 |
| **MD** tile | **Collected this month**: ₦; with slice 4, "82% of what fell due" | 2, 4 |
| **Sales** | Tiles *Offers waiting* and *Overdue* read the money model (Sales' spec) | 1, 4 |

## UI copy
| Where | Copy |
|---|---|
| Payment plans | Title "Payment plans" · subtitle "Sales picks one of these for each subscription. Changing a plan never changes existing subscriptions." · **New plan** · columns Plan · Deposit · Months · Price change · Projects · In use · "Default" badge · chips "Live", "Retired" · empty "No payment plans yet. A plan sets the deposit and how many months a buyer has to pay." → **New plan** |
| Template sheet | "New plan" / "24 months" · "Name", "Deposit at least", "Months, up to", "Price change", "Projects", "All projects", "Use as default" · helper "0 months and a 100% deposit makes an outright plan." · **Save plan** · ⋯ **Retire**, **Delete** |
| Plan step (in Sales' flow) | "Plan", "Deposit", "Months", "First instalment" · "Deposit ₦25,500,000.00 · due 14 Dec 2026" · "24 × ₦2,479,167.00 from 14 Jan 2027 · last ₦2,479,159.00" · "Legal fee ₦4,250,000.00 · with the deposit" · **Show all 26 rows** · "Paid in full with the deposit." |
| Payment plan card | "Payment plan · 24 months" · "Received ₦29,750,000.00 of ₦89,250,000.00 · 33%" · "Balance ₦59,500,000.00" · "Next due ₦2,479,167.00 on 14 Jan 2027" · row badges "Paid 12 Dec", "Due today", "12 days overdue", "Upcoming", "Void" · **Record receipt** · **Statement** · ⋯ **Reschedule plan** |
| Bank accounts | Title "Bank accounts" · **Add account** · "Victoria Gardens Dev. Ltd · Wema Bank · 0123456789 · NGN" · "Shown on letters and reminders" · empty "No bank accounts yet. Add the accounts buyers pay into, so letters and reminders show them." → **Add account** |
| Record receipt | Title "Record receipt" · "Adaeze Okonkwo · SUB-0142 · Victoria Gardens A-14" · "Amount", "Received on", "Method", "Into account", "Reference", "Bank narration, teller or POS slip number" · methods "Bank transfer", "Foreign transfer", "POS", "Cash", "Cheque" · "Record cheques once the bank has cleared them." · "FX rate · 1 GBP =", "CBN · 12 Jan 2027", **Edit** · "Applied oldest due first" · "Email the receipt to adaeze@…" · **Record ₦29,750,000.00 receipt** / **Record £12,600.00 (≈ ₦24,696,000) receipt** |
| Allocation preview | "₦3,000,000 received: ₦2,479,167 to instalment 3 (paid), ₦520,833 to instalment 4 (₦1,958,334 left)." · "₦500,000.00 is more than the balance. It will be kept as credit." · "Deposit fully paid. SUB-0142 becomes active." / "Deposit fully paid. SUB-0142 becomes active once KYC is verified." |
| Large cash | "Cash of ₦5,000,000 or more is held for AML review. It counts on Kelechi's balance now; the receipt goes out once someone else clears it." · button **Record and hold for review** · badge "Held for AML review" (amber) · **Clear** · "Clear RCT-0040?" · "Note" · **Clear and send receipt** |
| Receipts list | Title "Receipts" · "₦184,000,000 received this month · 23 receipts" · columns Date · Receipt · Buyer · Unit · Amount · Method · Status · chips "All", "Held for AML review", "Reversed" · empty "No receipts yet. A receipt records money a buyer paid and applies it to their instalments." → **Record receipt** · filtered "No receipts match these filters." → **Clear filters** |
| Receipt detail | "RCT-0031 · ₦29,750,000.00" · "Received 12 Dec 2026 · Bank transfer · Wema Bank ··6789 · ref FT26346XY" · "Applied to: Deposit (paid) · Legal fee (paid)" · "Recorded by Tunde Ola" · **Download PDF** · **Share** · **Email receipt** · ⋯ **Reverse receipt** · "Reversed on 9 Jan 2027 · approved by Aisha Bello" |
| Reverse | "Reverse RCT-0031?" · "The ₦29,750,000.00 comes off Adaeze's balance. Nothing is deleted." · "Reason" · **Send for approval** |
| Reschedule | "Reschedule plan" · "Balance ₦59,500,000.00" · "New months", "Next due" · "Now" / "New" · "Balance stays ₦59,500,000.00" · **Send for approval** |
| Refund | "Refund due ₦23,800,000.00 · ₦10,000,000.00 paid" · **Record refund payment** · "Amount", "Paid on", "From account", "Reference" · **Record ₦13,800,000.00 refund** · refund terms "On cancellation, keep", "On default, keep", "Clause" · "No refund terms for Lekki Pearl. The full amount received would be refunded." |
| Settings, reminders | "Automatic reminders" · "Email buyers 3 days before a due date, on the day, and 7 and 30 days after while it's unpaid." · switch · confirm "Turn on automatic reminders?" "Buyers will see these balances. Check imported balances first." **Turn on reminders** · "3 buyers have no email, so they won't get reminders." |
| Toasts | "24 months saved" · "Wema Bank ··6789 added to Victoria Gardens Dev. Ltd" · "RCT-0031 recorded · emailed to Adaeze" · "RCT-0040 held for AML review" · "RCT-0040 cleared · receipt emailed" · "Sent to Aisha Bello for approval" · "Refund of ₦13,800,000.00 recorded" · "Statement emailed to Chidi" · "Automatic reminders on" |
| Errors | "Deposit must be at least 30% (₦25,500,000.00)." · "The first instalment must be after the deposit date, 14 Dec 2026." · "The plan changed. Check the schedule and create again." · "SUB-0142 lapsed on 15 Dec 2026. Ask sales to start a new subscription, then record the money there." · "Chidi Eze's plan is in GBP. Record the GBP amount; naira payments on GBP plans come later." · "SUB-0142 changed while you were recording. Check the allocation and record again." · "Enter the FX rate and its source." · "Pick today or an earlier date." · "RCT-0031 has the same reference and amount, recorded 5 Jan 2027." · "The receipt wasn't emailed. Share it or try again." · "Only ₦13,800,000.00 is still due." |
| Permission | "Only finance can record receipts. Ask your organization owner." · "You recorded this receipt, so someone else approves its reversal." · "You recorded this receipt, so someone else clears it." · "Only owners and admins change payment plans." |
| Email, receipt | Subject "Vento Homes: receipt RCT-0031 for Unit A-14" · first line "Thank you, Adaeze. We received ₦29,750,000.00 on 12 Dec 2026 for Unit A-14, Victoria Gardens Phase 2." · "Balance: ₦59,500,000.00. Next instalment: ₦2,479,167.00 on 14 Jan 2027." · "Your receipt is attached." · footer with Victoria Gardens Dev. Ltd's name and contact details, no Vento Real Estate mark (decision 0045) |
| Email, reminder | "Hello Adaeze, instalment 2 of ₦2,479,167.00 for Unit A-14, Victoria Gardens Phase 2 is due on 14 Feb 2027. Pay ₦2,479,167.00 to Wema Bank 0123456789 (Victoria Gardens Dev. Ltd). Payment reference: SUB0142G. Thank you." (before 1 Jan 2027: "…, narration SUB-0142.") |
| Email, overdue | "Hello Tunde, ₦12,600,000.00 for Unit C-09, Lekki Pearl is overdue since 1 Oct 2026. Please pay at your earliest convenience or reply to discuss a plan." |
| Diaspora reminder | "Hello Chidi, instalment 3 of £2,450.00 for Unit B-02, Parkview Residences is due on 14 Mar 2027. Pay £2,450.00 by foreign transfer to Access Bank GBP 1234567890 (Parkview Residences SPV Ltd). Payment reference: SUB0143M. Thank you." (before 1 Jan 2027: "…, narration SUB-0143.") |

## Seed data (golden thread)
- **Templates** (organization): Outright (100%, 0 months), 6 months (40%), 12 months (30%, default), 24 months (30%), all 0% price change (the boards' +5% and +12% aren't seeded, so the golden thread's prices hold).
- **Collection accounts**: Victoria Gardens Dev. Ltd · Wema Bank · 0123456789 · NGN; Parkview Residences SPV Ltd · Access Bank · NGN, and Access Bank · GBP domiciliary · 1234567890; Lekki Pearl Estates Ltd · Zenith Bank · NGN. All fictional.
- **Adaeze, SUB A-14** (24 months, as in the worked example): RCT recorded by Aisha Bello (in the seed; Tunde Ola is a viewer there until custom roles) for ₦29,750,000.00 by bank transfer into Wema, covering deposit and legal fee, so the subscription is `active` (Sales' seed says so).
- **Chidi, Parkview B-02** (GBP, 12 months): deposit £12,600.00 by foreign transfer at ₦1,960/£ (CBN) = ₦24,696,000.00 (golden step 12).
- **Tunde Bakare, Lekki Pearl C-09** (₦72,000,000, 12 months, 30%): deposit ₦21,600,000 and five instalments of ₦4,200,000 paid; the three due on the 1st of the last three months unpaid, so on the seed date he is about 61–90 days overdue, ₦12,600,000.00 (golden step 18; the boards' "₦9.8m · 4 buyers" gives way). Dates are relative to the seed date.
- **New buyer for golden step 14's large cash** (a Sales seed row this spec adds): **Kelechi Nwosu** (Lagos, `local`, NIN verified), **Lekki Pearl C-04**, ₦72,000,000, 12 months, 30% deposit paid by transfer, so `active`; a ₦6,000,000.00 **cash** receipt for his first instalments is **held for AML review**, recorded by Aisha Bello and not yet cleared (Ngozi clears it in the demo).
- **Lekki Pearl refund terms** (slice 5): cancellation 10% (clause 9.1), default 15% (clause 9.2).
- **Automatic reminders** off (as for a new customer).

## Departures from the approved designs
| Screen | Change | Why |
|---|---|---|
| PlanTemplates | Called *Payment plans*; no Currencies column (every plan takes any currency); Price effect kept as **Price change** (question 4); no construction-linked row (R2); "Retired" stays | One currency rule from Sales; R2 |
| PlanBuilder | Not built: a plan is a deposit and equal monthly instalments; the template sheet is the builder | Release 1 plans need no custom rows; the boards' plans are all this shape |
| RecordReceipt | No currency picker (the plan's currency only, R2); no **Edit split** (oldest first only, question 8); "Value date" is **Received on**; receipt by email and Share, WhatsApp with `platform.whatsapp`; AML hold copy kept: balance updates now, receipt follows clearing | Questions 8, 10, 11 |
| SubscriptionDetail | Allocation threshold reads 50% (Sales question 13); commission line R2 | Sales spec |
| ReschedulePlan | No penalty or waiver; balance always equal | Question 16 |
| CancelSubscription | Refund quote has one deduction line with its clause, **Change deduction** with a reason | Question 15 |
| Receipt | Number `RCT-0031` per organization | One numbering style (SUB, LO, PO) |

## Screens this spec touches
| Screen | Board | Slice | What changes |
|---|---|---|---|
| Payment plans settings (templates list) and template sheet | PlanTemplates | 1 | Changed (row 130 rewritten) |
| Payment plan card on subscription detail (schedule, received, balance, next due, row badges) | SubscriptionDetail | 1, 2 | Changed (Sales' row) |
| Schedule annex on the letter of offer | DocOffer | 1 | Changed |
| Bank accounts (collection accounts) and collection account sheet | Finance, FinanceMobile | 2 | Changed (row 163) |
| Record receipt sheet | RecordReceipt | 2 | Changed (row 156) |
| Receipts list, receipt detail, reverse receipt | Receipts, ReceiptDetail, ReceiptReverse | 2 | Changed (row 157) |
| Clear held cash receipt dialog | – | 2 | New |
| Receipt PDF and receipt email | Receipt, EmailReceipt | 2 | Changed |
| Approval details: reversal, reschedule | Approvals | 2, 6 | Changed |
| Finance home tiles and queue; MD tile | Finance, ExecutiveHome | 2, 4 | Changed |
| Statement of account PDF | – | 4 | Changed (row 277) |
| Reminder and overdue emails; automatic reminders switch | EmailReminder; – | 4 | Changed (rows 254, 285) |
| Refund terms on the letter terms sheet; record refund payment sheet | –; – | 5 | Changed (row 147); New |
| Reschedule plan sheet | ReschedulePlan | 6 | Changed (row 131) |
| Integrations (Paystack), unmatched receipts queue | SetIntegrations, UnmatchedReceipts | 7 | Unchanged until slice 7 |
| Bank statement import and matching | PaymentMatching | 8 | Unchanged until slice 8 |

## Journeys
- **J-FIN-09** (new) · Set up payment plans and collection accounts. Test `e2e/finance/plans-and-accounts.spec.ts`.
- **J-FIN-01** · One allocation rule, credit beyond the balance, large cash held but counted, receipt emailed and shared, 2 clicks from the subscription. Test `e2e/finance/record-receipt.spec.ts`.
- **J-FIN-04** · Release 1 records the plan's own currency with the rate, source and date; cross-currency is R2.
- **J-FIN-05** · *Reverse a receipt* refuses with no rule; the recorder can't approve.
- **J-SAL-03** · Plan step: template, deposit, months, first instalment, live schedule from the shared function.
- **J-SAL-05** · Lean reschedule: balance over new months from a new date; no penalties.
- **J-SAL-04, J-SAL-06** · Money side: ageing, automatic reminders (off until turned on), statement; refund terms and refund payments.
- **J-ONB-03** · Paid to date comes in as one opening position, not historical receipts.

## Domain changes (`docs/DOMAIN.md`)
Applied to `DOMAIN.md` on 8 Dec 2026 with the owner's answers.
- **Payment plan:** replace with "A template a company offers (Settings → Payment plans): deposit at least %, months up to, price change % (question 4), projects, default. A subscription copies its values. Outright = 100% deposit, 0 months. Monthly only in Release 1; construction-linked R2."
- **Schedule** (new): a subscription's rows (deposit, charges, instalments), stored in versions; instalments are the remainder over the months rounded up to the whole unit, the last taking what's left; due dates keep the first date's day (month end when missing) and never move for weekends or holidays.
- **Instalment:** status worked out on read: `upcoming`, `due` (within 7 days), `partially_paid`, `paid`, `overdue` (the day after its due date; no grace period), `void`.
- **Deposit paid** (new): the deposit row fully paid; charges due with it don't count. **% paid** (new): received ÷ contract total including charges, rounded down.
- **Receipt:** reference `RCT-0001`; against one subscription; plan's currency only in Release 1; allocation oldest due first (deposit, charges, instalments on the same date); credit beyond the balance; cheques recorded once cleared; status `recorded`, `held` (large cash, counted, no receipt sent until cleared), `reversed` (*Reverse a receipt*, Finance, refuses with no rule, recorder excluded); never edited; kind `opening` for paid to date from an import.
- **Collection account** (new): a company's bank account buyers pay into, in one currency, shown on letters and reminders.
- **Opening position** (new): paid to date from the sales register, one line, no receipt or ledger posting.
- **Delinquency:** drop "past the grace period"; ageing by oldest overdue row; automatic reminders 3 days before, on the day, 7 and 30 days after, off until finance turns them on.
- **Refund terms** (new): per project, % kept on cancellation and on default, each with its clause. **Refund:** due from the approved quote; paid in parts.
- **Reschedule** (new): unpaid balance over new months from a new date, *Reschedule a payment plan* (Finance), paid rows unchanged.
- **Approvable action:** add *Reverse a receipt* and *Reschedule a payment plan*.
- **Statutory rule:** add `aml.cash_limit_individual` and `aml.cash_limit_company` (MLPPA 2022 s.2(1), unverified).
- **Open questions:** close "Default grace period" (none; question 7); keep the foreign-currency provider question for slice 7.

## Out of scope / later
- The ledger itself (chart of accounts, postings, trial balance), FX revaluation, intercompany receipts, period close (Finance's own spec; R1 ledger, R3 close).
- Cross-currency receipts (R2), construction-linked plans (R2), quarterly or custom-row plans, late-payment penalties, interest and waivers.
- Manual allocation splits; receipts across several subscriptions in one entry (Paystack does it for virtual accounts in slice 7).
- WhatsApp templates (with `platform.whatsapp`), SMS, reminder schedule settings (R2).
- Buyer portal screens and **Pay now** (the buyer portal brick reads this spec's model and Paystack's link).
- Commission maths (Sales slice 9 reads cleared receipts).
- AML review queue across modules and SCUML/NFIU filing records (Compliance spec); this spec only holds and clears large cash.
- Paying refunds through Paystack transfers; refunds are recorded after the bank pays them.

## Open questions (decided)
The owner accepted every recommendation on 8 Dec 2026.

1. **Slices and release.** *Recommended:* slices 1 (plans and schedules) and 2 (manual receipts) are both released with Sales slice 3; 3 with Sales slice 5 (the import); 4 and 5 with Sales slice 7 (overdue and ending) (Sales numbers as renumbered on 8 Dec 2026, when the application form became Sales slice 4); 6 to 8 follow in Release 1; cross-currency is R2. *Why:* a sale only goes active when the deposit is recorded, so selling without receipts strands every offer.
2. **Keeping Sales and receipts together.** *Recommended:* a release hold (`sales` doesn't leave `internal` until slice 2 is releasable), no catalog change. *Why:* one line in the release plan, nothing to undo later; every plan includes both anyway.
3. **Where plans live and who sets them.** *Recommended:* organization-wide in Settings → Payment plans, each for all or chosen projects, one default; Owner and Admin edit, no approval; four starter plans. *Why:* most developers offer the same plans across estates; it's a rare policy decision.
4. **Price change by plan (changes Sales' seam).** *Recommended:* yes, one optional % per plan (−20 to +30), on its own line in the price step and letter, applied after the discount. *Why:* Nigerian developers price by tenure ("outright 5% off, 24 months +12%"); without it, every such sale needs a discount approval or carries the wrong price.
5. **What "deposit paid" and "% paid" mean (Sales reads both).** *Recommended:* deposit paid = the deposit row alone (charges due with it don't hold up activation); % paid = received ÷ total including charges, rounded down. *Why:* matches the letter's "deposit of ₦25,500,000"; never shows 50% at 49.6%.
6. **Rounding.** *Recommended:* instalments rounded up to the whole naira (or pound, dollar, euro), the last instalment takes what's left; deposit to the kobo. *Why:* round numbers on the letter, money a little earlier, and the total always exact.
7. **Dates and grace.** *Recommended:* due dates never move for weekends or holidays; same day each month (month end when missing); overdue the day after; no grace period. *Why:* one date everyone quotes; transfers clear every day; reminders carry the tact.
8. **Allocation.** *Recommended:* oldest due first only (deposit, charges, instalments on the same date), no manual split; extra beyond the balance kept as credit. *Why:* one rule nobody argues with, and it's what auditors expect.
9. **Maker-checker on receipts.** *Recommended:* recording needs no approval; reversing needs Finance, refuses with no rule, and the recorder can't approve; cheques recorded once cleared. *Why:* 20-second recording, the bank alert is the evidence, and no money comes off a balance on one person's say.
10. **Large cash.** *Recommended:* cash at or above the MLPPA s.2 limits (rules, unverified: ₦5m individual, ₦10m company) is held for AML review: counted on the balance now, receipt sent once someone else with Compliance edit clears it; built in slice 2. *Why:* the boards' rule; the law is about the payment, not the buyer's place in the queue.
11. **Foreign receipts in Release 1.** *Recommended:* in the plan's own currency only, with CBN rate, source and date; naira on a GBP plan waits for R2. *Why:* covers the golden thread's diaspora case with exact allocation; cross rates add FX gain and loss work.
12. **Receipts before the ledger exists.** *Recommended:* receipts carry everything the ledger needs, and the ledger brick posts all earlier receipts once when it ships. *Why:* receipts are never edited, so a catch-up is exact, and collections aren't held back for the ledger.
13. **Small seam changes.** *Recommended:* Extend offer moves the deposit due date and can't reach the first instalment; `subscriptionMoney` adds `credit`. *Why:* otherwise the deposit is "overdue" on a valid offer, and credit is invisible to Sales.
14. **Reminders.** *Recommended:* automatic by email at 3 days before, on the day, 7 and 30 days after; one switch, off until finance turns it on; no penalties in Release 1. *Why:* the journeys' default; the release plan keeps them off until balances are confirmed.
15. **Refund terms.** *Recommended:* per project, two numbers (% kept on cancellation, % kept on default) each with its clause, on the letter terms sheet; the cancel sheet may change the deduction with a reason. *Why:* covers most contracts in two fields; odd cases go to the approvers with the reason.
16. **Reschedule.** *Recommended:* spread the unpaid balance over new months from a new date, balance unchanged, Finance approves, no penalties or waivers in Release 1. *Why:* the monthly real case is "give me more time"; penalties need their own contract rules.
