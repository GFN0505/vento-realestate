# Lock a finished month

Once a month's books are right, lock it so nothing dated in it can change. Each company is locked on its own, through a month-end. Reports, exports and drill-downs keep working; only new records dated in a locked month are refused. Month locking is in early access.

**Check the month**
1. Open **Finance → Accounting → Month locking** (or **Go to Month locking** in Ctrl K) and choose the company at the top.
2. The page says where the lock stands ("Locked through 31 Oct 2026 · locked 4 Nov 2026 by Aisha Bello") and shows the first finished month that isn't locked, such as "November 2026" with "6 of 9 done" (11 items when your organization records bills, 13 with Taxes, and two more for a company with a Paystack account).
3. The checklist is worked out from your records; nobody ticks it. Open items come first, each with what was found and a link to where it's fixed. Done items fold under "6 done".

What each item checks, as at the month's last day:
- **Money held for AML review**: receipts in the month still held for review. **Open held receipts** to clear or reverse them.
- **Suspense**: anything left on suspense (2290). Move it to the right account with a manual journal.
- **Goods received over 60 days ago** (with bills): deliveries received 60 days or more before the month-end that no approved bill has cleared, largest first ("GRN-0003 · BUA Distributors Ltd · 72 days"), and "on BILL-0004, waiting for approval" when a bill waiting for approval takes one. Each delivery opens its purchase order, where ⋯ **Record bill** starts the bill; when they're all on one purchase order, **Open PO-0007** opens it.
- **Buyer money held**: buyer deposits and charges (2200, 2210) against each sale's payments, up to 5 sales named ("SUB-0142 · differs by ₦250,000.00").
- **Refunds payable**: 2220 against the refunds still due.
- **Trade payables** (with bills): what trade payables (2100) say you owe each vendor against what's left on their approved bills once payments are taken off, up to 5 vendors named. A difference usually means a manual journal on 2100. **Open bills to pay** opens Bills for the company. See [Record and approve a bill](bills.md).
- **WHT ready to remit** (with Taxes): open when an earlier month's WHT wasn't remitted by its due date ("₦300,000.00 not remitted by its due date", titled *WHT overdue*, each month and tax office named, such as "October 2026 · NRS · due 21 Nov 2026"), or while a payment reversal with WHT dated in the month waits for approval. Otherwise done, with what's left and by when ("₦892,000.00 to the NRS by 21 Dec 2026 · ₦40,000.00 to the Ogun State IRS by 30 Dec 2026") or "Nothing left to remit for November 2026." It opens Taxes on that month. See [Record a WHT remittance](remit-wht.md).
- **WHT payable** (with Taxes): what WHT payable (2310 for the NRS, 2315 for states) moved since your books started, per vendor, against the WHT kept back on payments less what was remitted: "WHT payable agrees with payments and remittances." A difference reads "1 vendor differs from payments and remittances · ₦392,000.00", names up to 5 vendors with their amounts, and links the account's ledger. It usually means a manual journal on 2310 or 2315; WHT from your old books in the opening balances is outside it.
- **Goods received not billed**: 2120 against the deliveries received, less what approved bills cleared.
- **Construction cost**: what deliveries put on 1420 since your books started against the deliveries behind them. Other costs on 1420, such as the opening balance or bills in later releases, aren't part of it.
- **Opening balance equity**: should be nil once the opening balances are settled. A revaluation of the start leaves it open until 3200 is journalled out to retained earnings.
- **Between companies**: each pair of your companies agrees.
- **Unmatched money in** (with Paystack): Paystack payments still waiting in *Unmatched money in* at the month-end, including ones left for later ("1 payment still in Unmatched money in · ₦150,000.00"), up to 5 named by day, reason and amount (money in another currency in its own currency). **Open Unmatched money in** to match them to a sale or close foreign money. Done when none is waiting. See [Match money Vento Real Estate couldn't place](unmatched-money-in.md).
- **Paystack clearing** (with Paystack): each Paystack account's clearing balance against the payments Paystack still owed you at the month-end ("Paystack clearing is ₦2,000.00 more than the payments Paystack still owes you at 31 Dec 2026 · 1 settlement flagged"). A settlement that didn't add up leaves its difference here until a manual journal or a reversal fixes it; **Mark explained** on the settlement doesn't clear this item. **Open Paystack settlements** shows them. If your books started with Paystack money not yet paid out, type it in the opening balances on the company's Paystack account, or this item differs by it. See [Get paid through Paystack](paystack-payments.md).
- **Bank statements** (with bank statements): each bank account's last imported statement against your books at the month-end: "Every bank account agrees with its last statement at 31 Dec 2026." Open when an account differs ("1 bank account differs from its statement · 6 lines to match", each account named with its difference in its own currency) or its last statement ends before the month-end. **Open statement** goes to it. A line whose receipt or bank item was dated later because the month was locked counts as matched. Accounts with no statement imported are left out. See [Match a bank statement](match-bank-statement.md).
- **Revaluation**: every foreign bank balance and foreign refund owed is at the month-end's closing rate ("2 foreign balances aren't at the 31 Oct 2026 rate · net gain ₦207,900.00"). **Revalue at 31 Oct 2026** opens the revaluation for the company and date (once done, **Open revaluation**); it's open too when a currency has no rate for the month-end. See [Keep FX rates and revalue foreign balances](fx-rates-and-revaluation.md).

A difference on a control account usually means a manual line on it, or a record changed after it posted. A control account's link opens its ledger for the month.

Below the checklist, **Deliveries posted after their month** lists goods received for a locked month that posted on the first open day, and **Journals waiting for approval** lists journals dated in the month that haven't been approved yet. Bills waiting for approval with a bill date in the month are listed there too, each opening the bill: "BILL-0004 is waiting for approval and dated 28 Nov. If it's approved after the lock, its request expires and the bill goes back to draft." (the heading reads *Bills waiting for approval*, or *Waiting for approval* when there are both). A WHT remittance's reversal waiting while today is in the months is listed too, opening the request: "Reverse November 2026 WHT to the NRS · paid 15 Nov. It posts on the day it's approved, so if that's after the lock, its request expires; ask again next month."

If you can see only some of your companies, a pair with a company you can't see can't be checked: **Between companies** shows a question-mark icon and says "1 pair includes a company you can't see", so your checklist can differ from a colleague's who sees every company. An item that can't be checked counts as open.

**Lock the month**
1. Click **Lock November**. The sheet says what stops ("Anything dated 1–30 Nov 2026") and what still works.
2. If any item is open, say why you're locking anyway in **Reason to lock with 2 open items**. The reason and what the checklist showed are kept with the lock.
3. Click **Lock November**. The page now reads "Locked through 30 Nov 2026", and December's checklist starts.

If more than one finished month isn't locked, **Lock through** picks a later one; locking it locks the months before it too ("Locks October–November 2026"). A month can be locked only after it has ended (November from 1 December, Lagos time), and only after the books have started and finished posting their records.

If the list or the lock changes while the sheet is open, the sheet says so and keeps your reason: check what changed and lock again.

**Lock every company at once**
1. With **All companies** at the top, Month locking lists each company with its lock and the months it would lock ("Locks October–November 2026"), how many items are open, or why it can't be locked. Companies with open items come first. Click a company to open it on that month.
2. Click **Lock November**. The sheet lists each company it will lock with its open items and their amounts, journals waiting for approval (they expire if approved after the lock) and where late deliveries post; on a phone, tap a company to see them. The companies it won't lock are listed with why (books not started, a reopen waiting, already locked, a checklist that couldn't load).
3. If any company has open items, give one reason; it's kept with those companies' locks.
4. Click **Lock November for 3 companies**. Each company locks on its own, so one company's problem never stops the others. The sheet, now titled **What happened**, lists each company: *Locked*, *Already locked*, *Skipped* with why, or *Won't be locked* for the ones it didn't send. Open a skipped company to look at it and lock it on its own.

**Reopen a month**
1. Under **Locked months**, click **Reopen**.
2. Pick **Reopen from**: that month and every later month reopen together.
3. Say why in **Reason** and click **Send for approval**. The owner approves by default (your owner can change this in **Settings → Approval rules**); you can't approve your own request. If you're the only owner, you confirm it yourself and the audit trail says so.
4. While it waits, the page shows "Reopening from October 2026 waiting for approval by Owner", with "nothing reopens until it's approved" under it and **Cancel request**, and the company can't be locked.

Once approved, the reopened months take records again until they're locked again. Reports already sent to your accountant may change.

**What happens to records dated in a locked month**
- Receipts, refund payments, endings of a sale with money received, manual journals, opening positions and bills booked in a locked month are refused where they're recorded, with what you typed kept: "November 2026 is locked for Victoria Gardens Dev. Ltd. Date it in December or ask for November to be reopened."
- Goods received for a locked month still record, and post on the first open day with a note ("Received 30 Nov 2026 · posted 1 Dec 2026 because November 2026 is locked"). They stay where they posted if the month is reopened later.
- Requests waiting for approval aren't cancelled by a lock. If one dated in a locked month is approved, it doesn't post: it expires with the lock words, a journal comes back to **Drafts** marked *Out of date*, and a bill goes back to draft to be booked on an open day and sent again. If the month was reopened first, it posts as normal.

Locking needs Accounting edit; reading the page needs Accounting view.

**Related**
- [Check your books: journals, account ledgers and the trial balance](journals-and-trial-balance.md)
- [Post a manual journal](manual-journals.md)
- [Start your books](start-your-books.md)
- [Keep FX rates and revalue foreign balances](fx-rates-and-revaluation.md)
- [Record and approve a bill](bills.md)
- [Record a WHT remittance](remit-wht.md)
- [Approve or reject a request](../getting-started/approve-or-reject-a-request.md)
