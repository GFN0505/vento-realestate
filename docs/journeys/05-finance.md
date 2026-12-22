# Finance

## J-FIN-01 · Record a bank-transfer receipt
**Who / how often:** Finance officer, many times a day.
**Starts from:** ⌘K "Record receipt", the subscription, or the Finance home.

**Steps** (per [the payments spec](../specs/payments-and-collections.md), slice 2)
1. From the subscription: **Record receipt** (1). From ⌘K "Record receipt" (1): pick the subscription by buyer, phone, unit or SUB number (2). *Record receipt sheet* (full screen on phones): amount (in the plan's currency), received on (today), method (bank transfer pre-filled), into account (the subscription company's accounts; last used remembered on this device), reference (bank narration, teller or POS slip number); "Email the receipt to adaeze@…" on.
2. The allocation preview (*Applied oldest due first*) updates as the amount is typed, deposit then charges then instalments on the same date, each row with what it takes and what's left ("Deposit · Due 20 Dec 2026 · paid · ₦25,500,000.00"). "Deposit fully paid." There is no manual split. Anything beyond the whole balance: "₦500,000.00 is more than the balance. It will be kept as credit."
3. **Record ₦29,750,000.00 receipt** (2, or 3 from ⌘K). Cash that the server will hold reads **Record and hold for review** before it's sent: at or above the dated limit for the buyer's type (foreign cash at the higher of the typed rate and the sale's rate), the buyer's uncounted cash that day taking it there (structuring), or a rate further from the sale's than the FX tolerance. It counts on what the buyer has paid now; the receipt goes out once someone else with Compliance edit clears it. The amount box refuses "1.000.000,50", two points, a comma after the point and more than 2 decimals, saying why.
4. Toast "RCT-0031 · ₦29,750,000.00 recorded · emailed to Adaeze" with **Share** (phones) or **Download PDF**, and "SUB-0142 is now active.", "Deposit received. Waiting for KYC verification." or "Credit ₦5,600,000.00 kept." from the server's answer. A held receipt ends in a panel instead: what was recorded, why it's held, that it counts now, the same outcome lines, **Open RCT-0031**. The plan card shows a **Credit** line when receipts went past the plan, and "of which ₦X held for AML review" under Received. The receipt and its PDF are on *Finance → Receipts* and in the subscription's *Payments* card.

**Behind the scenes:** one transaction: receipt, allocations, audit event, `sales.onMoneyChanged` (offered → active when the deposit is paid and KYC verified; active → completed when fully paid), and the ledger seam (posting is the ledger spec's; receipts recorded before it ships are posted by its catch-up). The PDF is drawn from a snapshot and emailed after commit. Commission earning (R2) and the buyer portal read the same records.
**Watch for:** a part deposit (stays offered, won't lapse); a lapsed, cancelled or defaulted subscription (refused with the next step); the same reference and amount within 90 days (warning naming the other receipt, **Record anyway**); a date in the future or before the subscription; two people recording on one subscription at once (both land, in order); offline (input kept, "Receipts are recorded when you're back online."); an answer lost on a weak network (the retry sends the same request key and gets the same receipt; the key with a different amount, currency, account or date is refused, `request_key_reused`); a failed email ("The receipt wasn't emailed. Share it or try again."). Cheques are recorded once cleared. Receipts into another company's account aren't offered (intercompany is R3); closed periods arrive with period close (R3).
**Target:** under 20 seconds, 2 clicks from the subscription, 3 from ⌘K. **Test:** `e2e/finance/record-receipt.spec.ts` **Status:** built (changed: no "becomes active" in the preview; a held receipt ends in a panel; the account is remembered per device; the toast names the amount)

## J-FIN-02 · Paystack payment lands automatically
**Who / how often:** Nobody acts; finance reviews exceptions.

**Steps**
1. Buyer transfers to their dedicated virtual account (or pays by card from the portal).
2. Paystack webhook → verified signature → transaction verified with Paystack → receipt created and allocated as in J-FIN-01.
3. Buyer gets the receipt on WhatsApp; the sales agent's timeline shows it.
4. If the amount can't be allocated (no open instalment, unknown account): it lands in the *Unmatched receipts queue* for finance.

**Watch for:** duplicate webhooks (idempotent by Paystack reference); webhook before the subscription exists; Paystack fees posted as a separate expense line.
**Test:** `e2e/finance/paystack-webhook.spec.ts` (with the Paystack test-mode fixtures) **Status:** draft

## J-FIN-03 · Import a bank statement and match
**Who / how often:** Finance officer, daily or weekly.
**Starts from:** *Bank accounts* → "Import statement".

**Steps**
1. Upload the bank's CSV/Excel export; bank format remembered per account.
2. *Bank statement import and matching:* each credit line with a suggested match (by reference, amount and name rules; AI suggestions if the add-on is on, J-AI-02).
3. Confirm matches one by one or "Confirm all exact matches". Unmatched lines can be matched manually or left for later.

**Behind the scenes:** confirmed lines become receipts (J-FIN-01 logic); lines already recorded manually are detected and linked instead of duplicated; reconciliation status per bank account.
**Test:** `e2e/finance/statement-matching.spec.ts` **Status:** draft

## J-FIN-04 · Receive a diaspora payment in GBP
**Who / how often:** Finance officer, weekly.

**Steps** (payments spec, slice 2)
1. Chidi's subscription (plan fixed in GBP) → **Record receipt** (1). The amount is in GBP (the plan's currency), £12,600.00; method **Foreign transfer**; into the Parkview GBP domiciliary account.
2. FX rate: the last rate used shows in one line, "₦1,960/£ · CBN · 13 Dec 2026 · Last rate used, 7 Dec · Edit"; **Edit** opens rate, source, date and an optional **Why?** (saved in the receipt's note). With no rate yet, the fields are open. "≈ ₦24,696,000.00" shows under the amount. (Finance has no daily rates yet, so there is no "Edited" tag or "differs from CBN" line.)
3. **Record £12,600.00 (≈ ₦24,696,000) receipt** (2). Allocation is in GBP, so it's exact.

**Behind the scenes:** amount, currency, rate, source, rate date and NGN equivalent stored; the NGN equivalent is for the ledger and Reports.
**Watch for:** a weekend date (the last published rate, labelled "CBN · Fri 8 Jan 2027"); a naira payment on a GBP plan is refused in Release 1 ("Chidi Eze's plan is in GBP. Record the GBP amount; naira payments on GBP plans come later."); cross-currency with a cross rate via NGN and FX gain or loss is R2 (payments slice 9).
**Test:** `e2e/finance/record-receipt.spec.ts` (the GBP case) **Status:** built (changed: Why? goes into the note; no "Edited" tag until FX rates ship)

## J-FIN-05 · Reverse a wrong receipt
**Who / how often:** Finance officer, rare. Needs approval.
**Starts from:** *Receipt detail* → "Reverse receipt".

**Steps** (payments spec, slice 2)
1. *Receipt detail* ⋯ **Reverse receipt** (1): the sheet lists what comes off each row it paid and says "This comes off what Adaeze has paid: ₦3,000,000.00. Nothing is deleted." → reason (*Recorded twice*, *Wrong subscription*, *Wrong amount*, *Payment recalled by the bank*, *AML review*, *Other*) → **Why?** → **Send for approval** (2).
2. The approver opens it in the *Approvals inbox* and **Approve reversal of ₦3,000,000.00**. The person who recorded the receipt can't approve it; with no rule for the company the request is refused before saving (*Reverse a receipt* never runs on one person's say).

**Behind the scenes:** on the last approval, one transaction: the receipt is `reversed` (nothing deleted), its allocations stop counting, instalment statuses follow, Sales is told (a subscription never moves back; Home shows "Deposit no longer covered on SUB-0142"), and the ledger seam posts the reversal. Other receipts keep their allocations. The PDF reads "Reversed on 9 Jan 2027". The buyer isn't emailed.
While it waits, the receipt shows "Reversal waiting for approval by …" (with **Cancel request** for the person who asked) and the money still counts.
**Test:** `e2e/finance/reverse-receipt.spec.ts` **Status:** built (changed: the sheet lists what comes off each row)

## J-FIN-06 · Pay a contractor bill with WHT
**Who / how often:** Finance officer, weekly.
**Starts from:** *Vendor bills and payments* → "New bill", or from a received PO.

**Steps**
1. Bill: vendor, invoice number, date, lines (from the PO if linked), VAT if charged.
2. "Pay": amount, bank account. WHT worked out on the amount before VAT, from the current statutory rule for that vendor type and service (the higher no-TIN rate applies if the vendor has no TIN) ("WHT 5%: ₦1,250,000 withheld; pay ₦23,750,000").
3. Payment approval if above the threshold. Record payment. WHT credit note generated for the vendor.

**Behind the scenes:** ledger: Dr payable, Cr bank, Cr WHT payable; WHT appears on the tax summary for remittance; vendor without TIN flagged.
**Test:** `e2e/finance/vendor-bill-wht.spec.ts` **Status:** draft

## J-FIN-07 · Draw down construction finance
**Who / how often:** Finance manager, monthly or per milestone.
**Starts from:** *Construction facilities and drawdowns*.

**Steps**
1. Facility detail: limit, drawn, available, rate, tenor, repayment schedule.
2. "Record drawdown": amount, date, purpose (linked to project phase), bank's disbursement reference.

**Behind the scenes:** ledger entries in the SPV; interest accrual schedule; facility headroom shown on the executive home.
**Test:** `e2e/finance/facility-drawdown.spec.ts` **Status:** draft

## J-FIN-08 · Close the month and produce statements
**Who / how often:** Finance manager, monthly.
**Starts from:** *Period close and lock*.

**Steps**
1. Checklist per entity: unmatched receipts cleared, bank reconciled, revenue recognition run done, payroll posted, intercompany balanced, FX revaluation done. Each item links to its screen.
2. "Close October 2026" (approval rule). The period locks; postings into it are blocked.
3. *Financial statements:* trial balance, P&L, balance sheet, cash flow per entity or consolidated; export PDF/Excel.

**Watch for:** reopening a period (approval, audit event, reason); intercompany out of balance (blocks consolidation, shows the difference).
**Test:** `e2e/finance/period-close.spec.ts` **Status:** draft

## J-FIN-09 · Set up payment plans and collection accounts
**Who / how often:** MD or admin for plans, finance manager for accounts; once at go-live, then rarely.
**Starts from:** Setup checklist ("Add the accounts buyers pay into", done once a collection account exists), *Settings → Payment plans*, *Finance → Bank accounts*, or ⌘K.

**Steps** (per [the payments spec](../specs/payments-and-collections.md), slices 1–2)
1. *Payment plans settings:* four starter plans are already there: Outright (100%, 0 months), 6 months (40%), 12 months (30%, default), 24 months (30%). Olumide opens **24 months** (1) in the *template sheet*: name, deposit at least, months up to, price change (e.g. +12% when longer plans cost more), projects (all or chosen), use as default. **Save plan** (2). Toast "24 months saved. New subscriptions use it; existing ones don't change."
2. **New plan** for anything else ("18 months · 35%"); **Make default**, **Retire** a plan no longer offered (Undo) and **Delete** one nobody used (asks first) from the plan's ⋯ menu; **Retired** lists retired plans with **Restore**.
3. Aisha, once balances are right: *Settings → Payment plans* → **Automatic reminders** on (payments slice 4, built in Sales slice 7 PR 7): "Turn on automatic reminders?" → **Turn on reminders** → "Automatic reminders on". Finance opens Payment plans for this without Settings access (plans read-only).
4. Aisha: *Bank accounts* → **Add account** (1) → company, bank, account name, account number, currency, "Show on letters and reminders" (on) → **Save account** (2). Toast "Wema Bank ··6789 added to Victoria Gardens Dev. Ltd". A GBP domiciliary account for Parkview the same way.

**Behind the scenes:** templates are organization-wide; a subscription copies the template's values when it's created. Letters of offer and reminders print the subscription company's accounts in the plan's currency with "Use SUB-0142 as the narration." Audit `sales.plan_template.*` and `finance.collection_account.*`.
**Done when:** the plan step in a new subscription offers the plans with the default selected, and the letter of offer shows the account.
**Watch for:** a member without Settings edit sees plans read-only; deleting a plan in use ("24 months is used by 33 subscriptions. Retire it instead."); retiring the default ("Pick another default first."); a plan's currency with no account (Finance queue "No GBP account for Parkview Residences SPV Ltd" and the letter says "Payment details will follow from our finance team."); a 10-digit check on Nigerian account numbers.
**Target:** under 3 minutes for both. **Test:** `e2e/finance/plans-and-accounts.spec.ts`, `e2e/finance/reminders-switch.spec.ts` **Status:** built (plans in Sales slice 3 PR 5; collection accounts in Payments slice 2 PR 7: *Finance → Bank accounts* or ⌘K **Add bank account**; archive has Undo, archived accounts can be restored)
