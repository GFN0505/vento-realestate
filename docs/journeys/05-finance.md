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
**Watch for:** a part deposit (stays offered, won't lapse); a lapsed, cancelled or defaulted subscription (refused with the next step); the same reference and amount within 90 days (warning naming the other receipt, **Record anyway**); a date in the future or before the subscription; two people recording on one subscription at once (both land, in order); offline (input kept, "Receipts are recorded when you're back online."); an answer lost on a weak network (the retry sends the same request key and gets the same receipt; the key with a different amount, currency, account or date is refused, `request_key_reused`); a failed email ("The receipt wasn't emailed. Share it or try again."). Cheques are recorded once cleared. Receipts into another company's account aren't offered (intercompany is R3); a date on or before the books' start once opening balances are sent (refused under the date, naming the first open day, with what was typed kept); closed periods arrive with month locking (Finance slice 6).
**Target:** under 20 seconds, 2 clicks from the subscription, 3 from ⌘K. **Test:** `e2e/finance/record-receipt.spec.ts` **Status:** built (changed: no "becomes active" in the preview; a held receipt ends in a panel; the account is remembered per device; the toast names the amount)

## J-FIN-02 · Paystack payment lands automatically
**Who / how often:** Nobody acts; finance reviews exceptions.

**Starts from:** Once per company: *Settings → Integrations → Paystack* (Aisha asks, Olumide approves). Then nobody acts.

**Steps** (per [the finance spec](../specs/finance.md), slices 11–13, which take over payments slice 7)
1. *Integrations (Paystack):* Aisha types the company's secret and public keys, picks the account Paystack settles to, **Test connection** (1), **Send for approval** (2). The keys wait encrypted on a pending connection; Olumide **Approve** in the *Approvals inbox*. On approval the company gets a Paystack gateway account (never on letters) and each buyer with a live sale gets a dedicated virtual account, shown first on new letters, reminders and statements.
2. Adaeze transfers ₦2,479,167 to her virtual account (or pays by card from a payment link or the portal's **Pay now**).
3. Paystack's webhook → signature checked with that company's key → event stored → Vento Real Estate verifies the transaction with Paystack → a receipt on SUB-0142, allocated oldest due first, emailed to Adaeze (WhatsApp once `platform.whatsapp` ships). Money that reaches two of her sales in that company becomes two receipts with one Paystack reference.
4. Anything uncertain (unknown virtual account, a sale that no longer takes money, a date in a locked month or before the books started, a currency other than NGN) lands in *Unmatched money in* with the reason; finance **Find buyer** → **Match and issue receipt**.

**Behind the scenes:** receipt entry Dr Paystack clearing / Cr buyer money held; Paystack's fee from the verified transaction, posted once per transaction (Dr payment processing fees / Cr clearing); a daily pull at 06:00 posts each settlement (Dr bank / Cr clearing) and flags any that don't add up; unmatched money posts Dr clearing / Cr suspense and moves to buyer money held when matched. Webhooks are never gated by the flag.
**Watch for:** duplicate or out-of-order events (no-ops); a bad signature (401, nothing stored); Paystack asking for BVN validation for the company's category (no virtual accounts, payment links only; a BVN never enters Vento Real Estate); a settlement short of its payments (flagged, never plugged); disconnecting (no new virtual accounts; money already on its way is still recorded).
**Target:** under a minute from payment to receipt, no clicks. **Test:** `e2e/finance/paystack-webhook.spec.ts` (with the Paystack test-mode fixtures) **Status:** draft

## J-FIN-03 · Import a bank statement and match
**Who / how often:** Finance officer, daily or weekly.
**Starts from:** *Bank accounts* → "Import statement".

**Steps** (finance spec, slice 14, which takes over payments slice 8)
1. *Bank accounts* → Wema ··6789 ⋯ **Import statement** (1): upload the bank's CSV or Excel export; the columns are remembered per account. Lines already imported are skipped ("12 lines already imported").
2. **Import 42 lines** (2). *Bank statement import and matching* shows each credit with its match, by exact rules only: *Already recorded · RCT-0031* (same account and amount within 3 days), a Paystack settlement, *Exact · SUB-0142* (the narration has a SUB number and the amount is what's due), or *Check · amount differs*.
3. **Confirm 31 exact matches · ₦96,400,000.00** (3). *Check* lines are confirmed one by one. Everything else waits in *Unmatched money in*: **Find buyer** → **Match and issue receipt**, or **Not buyer money** → *Record bank item* (bank charges, interest, WHT deducted by the bank) or *Leave for later*.
4. *(Future step, moved from J-FIN-11 with Finance slice 5.)* **Record bank item** → *Bank charges* → **Record ₦2,350.00 bank charges** posts at once with no approval, and the line is matched.

**Behind the scenes:** a confirmed line becomes a receipt (J-FIN-01 logic) and posts like one; a line linked to an existing receipt or settlement posts nothing; a bank item posts at once with no approval. The account shows its balance check: statement closing balance against the ledger ("Agrees" or "Differs by ₦45,000.00").
**Watch for:** overlapping statements (no doubles); a SUB number with a different amount (never in the bulk confirm); a foreign account (the line's currency, the FX rate for its date); debits are not matched in Release 1 (R2). AI suggestions only with the add-on (J-AI-02), never confirmed without a person.
**Target:** a 200-line statement in under 3 minutes, 3 clicks. **Test:** `e2e/finance/statement-matching.spec.ts` **Status:** draft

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

**Behind the scenes:** on the last approval, one transaction: the receipt is `reversed` (nothing deleted), its allocations stop counting, instalment statuses follow, Sales is told (a subscription never moves back; Home shows "Deposit no longer covered on SUB-0142"), and the ledger seam posts the reversal: a mirror on its own day at the original rate; a receipt from before the books' start posts a fresh entry instead. Other receipts keep their allocations. The PDF reads "Reversed on 9 Jan 2027". The buyer isn't emailed. Journals shows the mirror ("Reverses JE-0214 of 12 Dec 2026", and "Reversed by …" on the original); a receipt from before the books' start shows a new entry naming the opening balances.
While it waits, the receipt shows "Reversal waiting for approval by …" (with **Cancel request** for the person who asked) and the money still counts.
**Test:** `e2e/finance/reverse-receipt.spec.ts` **Status:** built (changed: the sheet lists what comes off each row)

## J-FIN-06 · Pay a contractor bill with WHT
**Who / how often:** Finance officer, weekly; finance manager approves.
**Starts from:** *Bills* → **New bill**, or from a received PO.

**Steps** (finance spec, slices 8–10)
1. *Vendor bills and payments* → **New bill** (1) → vendor BUA Distributors Ltd → **From PO-0007** (2): lines fill with what's received and not billed at the PO rate (2,000 bags × ₦9,800 = ₦19,600,000.00, VAT 7.5% ₦1,470,000.00). Invoice number BUA-INV-55821, bill date, due date (30 days). Each line has a **WHT category**, pre-filled from the vendor (contractor → *Building construction*, vendor → *Supply of goods*). **Send for approval** (3).
2. Aisha **Approve a bill** in the *Approvals inbox* (the maker can't approve; owners may add an Owner step above ₦10,000,000).
3. Bill → **Record payment** (1): amount of the bill to settle (all by default), paid on, from account, reference. WHT is worked out per line on the amount before VAT, at the rule for that category in force on the payment date: "WHT 2% · supply of goods: ₦392,000.00 kept back. Pay ₦20,678,000.00 from the bank." **Pay ₦20,678,000.00** (2). For Lagos Roofing Co.'s ₦25,000,000 roofing bill the category is building construction, **2%** (₦500,000.00), not 5%.
4. *Taxes:* "WHT to NRS · ₦892,000.00 · due 21 Jan 2027" → **Record remittance** (1) → the NRS receipt reference → **Record ₦892,000.00 remittance** (2) → **Email credit notes** (3). Each *WHT credit note* (WHT-CN-0001 per company) shows the authority and reference.

**Behind the scenes:** each goods received note already posted Dr property under development / Cr goods received not billed. The bill posts Dr goods received not billed, VAT added to the project's cost (or input VAT for a company that claims it back) / Cr trade payables. The payment posts Dr trade payables / Cr bank and Cr WHT payable (NRS for companies, the state IRS for individuals). The remittance clears WHT payable. No second approval on the payment: the bill's approval is the control and the payment records what the bank paid.
**Watch for:** no TIN (WHT doubled to 4%: "Add Lagos Roofing Co.'s TIN to withhold 2%."); part payment (WHT pro rata; the bill is part paid); a small business under ₦2,000,000 for the month (no WHT, rule shown); more than is received on the PO (refused); a price different from the PO (amber, on the approval); the same invoice twice (refused); a missing WHT rule (refused, never 0%); a date in a locked month; an individual vendor's TIN shown as last 4 only.
**Target:** bill in 3 clicks, payment in 2, under a minute. **Test:** `e2e/finance/vendor-bill-wht.spec.ts` **Status:** draft

## J-FIN-07 · Draw down construction finance
**Who / how often:** Finance manager, monthly or per milestone.
**Starts from:** *Construction facilities and drawdowns*.

**Steps**
1. Facility detail: limit, drawn, available, rate, tenor, repayment schedule.
2. "Record drawdown": amount, date, purpose (linked to project phase), bank's disbursement reference.

**Behind the scenes:** ledger entries in the SPV: drawdown Dr bank (or Dr trade payables when the bank pays the contractor) / Cr construction loans; monthly interest accrual (e.g. ₦500,000,000 × 24% × 31/365 = ₦10,191,780.82) Dr borrowing costs in the project while it's actively being built (IAS 23), Dr interest expense when suspended or substantially complete / Cr interest payable, inputs stored; repayments Dr loan and interest / Cr bank. Facility headroom on the overview and the executive home.
**Release:** R3 ([finance spec](../specs/finance.md), *Construction finance is R3*): capitalising interest needs locked months and a trusted project cost from Release 1. Until then a drawdown is a manual journal on construction loans with a memo.
**Test:** `e2e/finance/facility-drawdown.spec.ts` **Status:** draft

## J-FIN-08 · Close the month and produce statements
**Who / how often:** Finance manager, monthly.
**Starts from:** Accounting → *Period close and lock*.

**Steps** (finance spec, slices 6, 7 and 15)
1. *Period close and lock:* the November checklist for Victoria Gardens Dev. Ltd, each item worked out (never ticked) and linking to its screen: no cash held for AML review, unmatched money cleared and suspense nil, Paystack clearing equals unsettled payments, each bank account agrees with its statement, goods received over 60 days with no bill, WHT ready to remit, revaluation run, control accounts equal their records, opening balance equity nil, companies' pairs agree. Items whose feature isn't on are left out.
2. *FX rates* → **Revalue at 30 Nov** (1): each foreign bank balance at the closing rate, with the difference → **Post revaluation** (2). Buyer money held is never revalued.
3. **Lock November** (3): "Nothing dated 1–30 Nov can be recorded after this. Reports still work." With open items, a reason is required. No approval: locking only restricts. The company now reads "Locked through 30 Nov 2026".
4. *Financial statements:* trial balance (built in Finance slice 4: *Accounting → Trial balance*, per company as at a date, **Export CSV**), P&L and balance sheet per company, or All companies as a plain sum labelled not consolidated; **Export** to Excel, CSV or PDF for the outside accountant.

**Behind the scenes:** anything dated in a locked month is refused at the source (receipts, reversals, endings, bills, payments, remittances, journals, bank items); a goods received note saved offline for a locked month posts on the first open day with a memo. The P&L shows no sales revenue: sales count at handover (R3). Retained earnings are worked out, never posted.
**Watch for:** reopening (*Reopen a month*, Owner by default, reason, every later month reopens with it; a sole owner may approve their own, marked in the audit trail); an approval approved after the lock with a date in it (expires); the start date's month (opening balances only). Consolidation with eliminations, cash flow, revenue recognition and payroll items are R3 and R4.
**Target:** 3 clicks from the checklist. **Test:** `e2e/finance/period-lock.spec.ts` **Status:** draft (step 4's trial balance built in Finance slice 4; the lock and the other statements later)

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
**Target:** under 3 minutes for both. **Test:** `e2e/finance/plans-and-accounts.spec.ts`, `e2e/finance/reminders-switch.spec.ts` **Status:** built (plans in Sales slice 3 PR 5; collection accounts in Payments slice 2 PR 7: *Finance → Bank accounts* or ⌘K **Add bank account**; archive has Undo, archived accounts can be restored; Finance slice 4: each account shows its ledger balance once the company's books have started, foreign ones at booked rates, and each company its total)

## J-FIN-10 · Start a company's books
**Who / how often:** Accountant, once per company at go-live; the MD approves.
**Starts from:** Setup checklist "Start your books for Victoria Gardens Dev. Ltd" (**Start books**), *Finance → Accounting → Books settings*, or ⌘K **Go to Books settings** / **Start the books** (**Adjust opening balances** once started).

**Steps** ([finance spec](../specs/finance.md), slice 3)
1. *Books settings* for Victoria Gardens Dev. Ltd (1): "Books in Vento Real Estate start after" 30 Nov 2026, a month-end before today (pre-filled: "the month before the first receipt (RCT-0001 on 3 Dec 2026)"); "VAT on costs": *Add to the cost* (sells only land or buildings) (pre-filled). **Start opening balances** saves whatever is unsaved (the pre-filled start, a VAT change) without a toast. With no start saved, Opening balances takes no lines and links back here.
2. **Opening balances** (2): four worked-out lines are already there and can't be typed: buyer money held ("Buyer money held · worked out from 214 sales", from receipts on or before the start), buyer charges held, refunds payable and goods received not billed. **Import trial balance** from the old books (account code, project where needed, debit and credit or one signed amount, Dr/Cr in any case; other company, currency amount, rate, rate date and source optional) or **Add line**. Every row is checked on the device and by the server before anything is saved, the problems listed together ("Row 3 · Account code: Enter an account code, like 6150", "Row 4 · Project: 1420 needs a project"); only a row that says Total is left out. A clean file replacing typed lines asks first with the counts ("Replace 2 typed lines with 3 from the file?"). The file's own rows for the worked-out accounts are left out, with the old books' figure under the line ("Your old books: ₦1,239,500,000.00 · difference stays on opening balance equity"). "Debits and credits differ by ₦3,500,000.00." → **Put the difference on opening balance equity** → "Balanced".
3. **Send for approval** with Why? (pre-filled "Opening balances at 30 Nov 2026 from the old books") (3); Send stays off until who approves is known. From now on, nothing dated on or before 30 Nov can be recorded for this company (refused under the date, what was typed kept). The organization's only owner confirms the amount instead and the books start at once.
4. Olumide **Approve opening balances** in the inbox (4), confirming "Start Victoria Gardens Dev. Ltd's books?" with **Approve ₦X**; the toast says "Books started for Victoria Gardens Dev. Ltd · posting 214 records since 1 Dec 2026". Books settings shows "Posting records since 1 Dec 2026 · 120 of 214" until the catch-up finishes; the round shows "Posted as JE-0001 on 24 Dec 2026, approved by Olumide Bankole" and the start "Fixed because the books have started."
5. Later: **Adjust opening balances** → "Adjust opening balances · 30 Nov 2026" → typed lines that balance → **Send for approval** → posted on the start date (while no month is locked): "Opening balances adjusted for Victoria Gardens Dev. Ltd".

**Behind the scenes:** the chart is the organization's, switched on for the company; each bank account gets its own ledger account. On approval the catch-up posts every receipt, reversal, refund, goods received note and Paystack record dated after the start, once, in date order; earlier ones are marked covered by opening balances. A receipt from before the start reversed later posts a fresh entry on its own day. If the catch-up stops on a record it can't post, Books settings names it and why, with **Try again**.
**Done when:** the trial balance as at 30 Nov 2026 equals the old books' closing balances with the worked-out lines, and December's receipts appear in Journals.
**Watch for:** a company not based in NGN (refused); the worked-out lines changing while waiting (the request expires: "The opening balances changed since they were sent. Check them and send again."); register imports dated after the start (a warning on send naming the import); a foreign line's rate not dated the start (a warning); anything left on opening balance equity (shown on the close checklist); a sales register imported after the start (posts against opening balance equity; refused once a later month is locked); a sole owner (may approve their own, marked in the audit trail).
**Target:** 4 clicks plus the import. **Test:** `e2e/finance/books-start.spec.ts` **Status:** built (Finance slice 3, changed: the start is a month-end before today; the file's own worked-out rows are left out with their figures; **Put the difference on opening balance equity**; adjust later with typed lines; the import is checked by the server before the replace confirm; a sender's own cancel reads "You cancelled the request."; on phones the foot shows one line and the next step only)

## J-FIN-11 · Post a manual journal and record a bank item
**Who / how often:** Accountant, weekly; finance manager approves.
**Starts from:** *Accounting → Journals* → **New journal**, ⌘K "New journal", or (with slice 14) a statement line in *Unmatched money in*.

**Steps** (finance spec, slice 5)
1. *Manual journal* (1) for Victoria Gardens Dev. Ltd: date (today), description, lines (account, debit or credit; *Details* asks for a project or the company on the other side where the account needs it). Dr 1240 Prepayments ₦1,250,000.00; picking Wema Bank ··6789 on line 2 fills the credit. "Debits ₦1,250,000.00 · Credits ₦1,250,000.00 · Balanced". **Save draft** keeps it under **Drafts**. **Send for approval** (2) → the shared sheet with the lines and Why? → **Send for approval**; it waits under **Waiting for approval**, read-only, with **Cancel request**.
2. The owner **Approve ₦1,250,000.00 journal** in the *Approvals inbox*, the lines in front of them. It posts with the next JE number; the toast names it and Journals → **Manual** lists it, "Drafted by Aisha Bello · approved by Olumide Bankole". A request sent back, expired or out of date returns the draft marked *Sent back*, *Expired* or *Out of date* with the comment.
3. *(With slice 14.)* Bank item: on an imported statement line, **Not buyer money** → *Record bank item* → *Bank charges* → **Record ₦2,350.00 bank charges** (2 clicks). It posts at once and the line is matched.
4. Reverse: the entry's ⋯ **Reverse journal** → *Reverse JE-0231?* with **Date** (today) and **Reason** → **Send for approval** → the shared sheet (Why? starts with the reason) → **Send for approval**. The entry shows "Reversal waiting for approval by …" with **Cancel request**. On **Approve reversal** the mirror posts on the day picked: "Reversed by JE-0240 on …" and "Reverses JE-0231 of …".
5. *Between companies* (Accounting, or ⌘K **Go to Between companies**): each pair of companies with each one's own figure as at a day and *Agrees* or *Differs by …*; each side opens its ledger.

**Behind the scenes:** drafts can be edited until sent; posted entries never change. **Reverse journal** on a manual entry goes through the same approval and posts a mirror. Lines on due from or due to related companies need the other company and feed the *Between companies* check (each company's own books, not consolidated).
**Watch for:** unbalanced drafts (Send off, with the difference); no approval rule (refused before saving); the maker approving (no approve button; refused); a line on buyer money held or another account Vento Real Estate posts itself (refused without Accounting approve and a reason); a locked month (under the date); a reversal dated before the journal or in the future (under Date); a reversal already waiting or posted (said on the reverse sheet, Send off).
**Target:** 2 clicks plus the shared Send, then the approver's 1. **Test:** `e2e/finance/manual-journal.spec.ts`, `e2e/finance/manual-journal-click.spec.ts`, `e2e/finance/manual-journal-gaps.spec.ts` (these two also cover *Between companies*; there is no separate `between-companies.spec.ts`) **Status:** built (journals; bank item with slice 14) (changed: the waiting line reads "Reversal waiting for approval by …", as every record's does; Between companies shows balances per pair, not transactions)

## J-FIN-12 · See where the money stands
**Who / how often:** MD, finance manager, daily, often on a phone.
**Starts from:** *Finance* in the sidebar or bottom tabs (it opens on *Overview*, beside *Receipts* and *Bank accounts*), or ⌘K **Go to Finance**.

**Steps** (finance spec, slice 1, with tiles added by later slices)
1. *Finance overview* for All companies or one company: **Collected this month** with last month, **Owed to you**, **Cash**, **You owe**, **Spent**, **Taxes due next**. Tiles whose feature isn't on are left out. No Profit tile in Release 1: sales count as income at handover.
   *Built in slice 1:* **Collected this month** (the naira total, "23 receipts · last month ₦151m", a line per foreign currency, "₦6m held for review") and **Owed to you** ("₦12.6m overdue · ₦654,169 due this week" over "9 buyers late · oldest 61–90 days" or "Nobody late"). Under All companies each tile has **By company** (open on a computer, folded on a phone). **Record receipt** sits in the header for members who can record; **Collected this month** opens *Receipts* on this month's days, with a removable date chip and the same total; the header names a company only when one is picked.
2. **Owed to you** (1) → *Buyers who owe*: overdue and due this week, **Send reminder** per buyer. **You owe** → *Bills to pay*. **Cash** → *Bank accounts*. A quiet **Profit and loss** link explains why there's no sales revenue yet.
   *Built in slice 1:* *Buyers who owe* opens on **All** with chips **Overdue · N**, **Due this week · N** and **All · N**, search (buyer, unit or SUB), sort (oldest first or largest first), the project filter, and the header's totals ("₦12,600,000 overdue · ₦654,169 due this week · ₦13,254,169 owed in all · 1 buyer late", the tile's split first). **Send reminder** opens the same sheet as Sales' *Overdue buyers* for that one buyer, sent through Finance. A buyer with no email can't be sent one ("No email on file"). The buyer's name opens the sale for members who can view Sales. The Profit and loss link waits for slice 15; *Bills to pay* for slice 8.
   *Built in slice 4:* **Cash** ("₦1.27bn" · "4 accounts", a line per foreign currency at booked rates, the companies whose books haven't started, "Still posting for …", amber when posting stopped) opens *Bank accounts*, where each account shows its ledger balance and each company its total. Home's *Cash, all companies* (Finance role) reads the same; with a project picked it says "Cash is per company. Clear the project to see it."

**Behind the scenes:** every figure is per company, foreign amounts per currency beside NGN totals, and only what the member's company and project limits allow. Collected counts receipts (held ones too, not reversed ones, not opening balances) at each receipt's recorded rate; Owed to you counts active sales' overdue amounts plus what falls due in the next 7 days, at each sale's fixed rate ("≈" for foreign sales). Home's *Overdue* tile opens *Buyers who owe* on **Overdue** for members who can view Finance.
**Watch for:** a member limited to one company (no All companies); nothing collected yet ("No money in yet this month." → **Record receipt**); nothing owed ("Nothing overdue or due this week."); a weak connection (skeletons in the final layout, **Try again** on a failed read); a Viewer (reads both pages, no **Record receipt** or **Send reminder**).
**Target:** 0 clicks to read, 1 to drill in, under 2 seconds on a phone. **Test:** `e2e/finance/finance-overview.spec.ts`, `e2e/finance/finance-overview-click.spec.ts` **Status:** built (slice 1: Collected, Owed to you, Buyers who owe; slice 4: Cash; You owe, Spent and Taxes due next with slices 8–10) (changed: Send reminder is per buyer with no bulk select; the empty Owed tile reads "Nothing overdue or due this week.")

## J-FIN-13 · Check the books
**Who / how often:** Accountant, daily; the outside accountant at month-end.
**Starts from:** *Finance → Accounting* (Journals on a computer), ⌘K **Go to Journals**, **Go to Trial balance**, **Go to Account ledger**, or a typed JE number.

**Steps** ([finance spec](../specs/finance.md), slice 4)
1. *Accounting* opens on *Journals*; under All companies she picks Victoria Gardens Dev. Ltd (1).
2. She types RCT-0031 in the search: its entry JE-0214 is the one row (2) → the entry: *Balanced*, "From receipt RCT-0031", its lines with Debit and Credit (3). **Open receipt** opens the receipt; Back returns.
3. *Trial balance* (1): as at today, Year to date, "Opening at 1 Dec 2026, the books' first day", every account by class with Opening · Debits · Credits · Closing, and at the foot "Closing debit balances ₦X" over "Closing credit balances ₦X" with *Debits equal credits*; an **As at** before the books start says when they start, with no foot. **This month**, an earlier **As at**, and "Show accounts with no balance" change it in place; **Export CSV** downloads it.
4. An account (Wema Bank ··6789) opens its *Account ledger* for the trial balance's days (2): the opening, debits, credits and closing, then each line oldest first with the balance after it; page 2 starts "Balance brought forward ₦X", the balance after page 1's last line (the server works it out; where the financial year rolls between that line and page 2's first, the year-roll row follows it); **Latest** jumps to the newest lines. A line's JE opens its entry, and the entry its source.
5. A reversed receipt's entry says "Reversed by JE-0230 on 9 Jan 2027"; the mirror says "Reverses JE-0214 of 12 Dec 2026", each a link.
6. *Bank accounts* shows each account's balance and each company's total; **Cash** on the overview opens it.

**Behind the scenes:** every view reads the lines in one order (entry date, JE number, line), so a running balance is the same on any page and equals the trial balance's closing. The financial year rolls on read: income and costs start at zero at the year start and earlier years' result shows inside retained earnings; nothing is posted (decision 0072). Bank balances and Cash are ledger figures, foreign ones at booked rates until revaluation (decision 0073). Exports need Accounting export with two-step and stop at 50,000 lines ("Narrow the dates to export. This period has 64,210 lines.").
**Done when:** debits equal credits as at any day, and a receipt's number leads to its entry, the entry to its lines and source, and each account to its ledger.
**Watch for:** a company whose books haven't started (the notice only, with **Start the books** for Accounting edit); opening balances waiting for approval; still posting ("Figures will change until it's done") or posting stopped (amber, with **Open Books settings**); an account switched off in the company (*Off in this company*, its history still listed); a member limited to projects (no Accounting); a Viewer (Cash and bank balances, no Accounting).
**Target:** an entry from its receipt number in 3 clicks; the trial balance in 1. **Test:** `e2e/finance/ledger-views.spec.ts`, `e2e/finance/ledger-views-click.spec.ts` **Status:** built (changed: the trial balance's rows open the ledger for its own days; Bank accounts' **View ledger** opens the bank account's own ledger account; a quiet row marks where the financial year rolls)
