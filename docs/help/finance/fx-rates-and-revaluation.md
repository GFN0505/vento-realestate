# Keep FX rates and revalue foreign balances

Add the day's exchange rate once, and Record receipt offers it whenever a buyer pays in pounds, dollars or euros. At each month-end, the same rates bring your foreign bank balances and the refunds you owe in a foreign currency to the month-end rate, in one entry. FX rates and revaluation are in early access.

**Add the day's rate**
1. Open **Finance → Accounting → FX rates** (or **Add FX rate** in Ctrl K) and click **Add rate**.
2. Pick the **Currency**, check the **Date** (today, or an earlier day; never a future one) and type the **Rate (₦ per 1)**, such as 1975 for ₦1,975.00 to the pound.
3. Pick the **Source**: **CBN official**, **Bank** (your bank's rate on the day) or **Manual**. For US dollars, CBN official is the NFEM rate the CBN publishes for the day; for pounds and euros, its central rate. Ask your accountant to confirm which CBN figure your company treats as "official", and use that one every day.
4. Add a **Note** if you like, then click **Add rate**.

Rates are typed by your team; Vento Real Estate doesn't fetch them. They belong to your organization, so every company is offered the same rate. The strip at the top says what Record receipt offers today for each currency, or "No rate in the last 7 days" with **Add GBP rate**. A rate far from the week before asks you to check it first (**Add anyway** if it's right). If a rate already exists for that currency, day and source, you're told so; with Accounting edit for every company you're offered **Correct it**, which opens that rate.

**Weekends and holidays**
A day without its own rate borrows the latest rate from the 7 days before, and says which day it's from: a receipt on Sunday 1 Nov 2026 is offered "CBN · Fri 30 Oct 2026". After 7 days with no rate, FX rates offers nothing until you add one.

**Correct, remove or withdraw a rate**
- A rate nothing has used yet can be fixed with **Correct** (only the rate and note change; the currency, date and source are shown but fixed) or taken out with **Remove**, which you can undo from the message that follows.
- Once a receipt, refund, sale or revaluation has used a rate, it can't be changed. Choose **Withdraw**, say why, and then add the right rate. The withdrawn rate stays in the list, struck through with who withdrew it and why (switch on **Show withdrawn** to see it). Receipts that used it keep the rate they were recorded at.

Correcting, removing and withdrawing need Accounting edit for every company, because every company is offered the same rates. Adding a rate needs Accounting create.

**What Record receipt offers**
For a sale in a foreign currency, Record receipt shows the offered rate in one line, such as "₦1,975/£ · CBN · Fri 30 Oct 2026 · Edit". Change **Received on** and it looks again for that day. Click **Edit** to type another rate, for example the rate on the bank's advice: the sheet then shows **Edited** and how far it is from the CBN rate ("differs from CBN by 2.1%"). That's for your information only; the receipt still records. **Use CBN rate** puts the offered rate back. If there's no CBN rate in the 7 days, the last rate used on the sale is shown instead.

**Revalue at month-end**
1. Open the revaluation page. You can get there from the **Revaluation** item on *Month locking* (**Revalue at 31 Oct 2026**), from **Month-end revaluation** at the foot of FX rates with the company picked at the top, or from **Revalue foreign balances** in Ctrl K.
2. Check the **Date**. It opens on the oldest month-end that hasn't been revalued; earlier ones read "· revalued".
3. Under **Closing rates**, each currency shows the rate it will use, with its source and date. Use **Change** to pick another rate from the same 7 days. If a currency has no rate, the page says "No GBP rate for 31 Oct 2026 or the 7 days before." Click **Add GBP rate**: the currency and date are filled in, and the page updates once you add it.
4. **Foreign balances** lists each foreign bank account, then each sale's refund still owed in a foreign currency ("SUB-0098 · Refunds payable"), with the foreign balance, its naira in the books today, the closing rate, the naira at that rate and the difference ("+₦378,000.00 gain", "−₦170,100.00 loss"). Balances already at the rate are folded away.
5. Check the total ("Gain ₦207,900.00 to 7110 FX gains and losses: unrealised") and click **Post revaluation**.
6. The confirmation lists the entry's debit and credit lines. Click **Post ₦207,900.00 revaluation**. The message names the entry, with **Open JE-0231**; the page stays on the date you posted, and with nothing left to move offers **Open Month locking** to lock the month. The checklist item turns done, and its link reads **Open revaluation**.

If **Post revaluation** is off, the reason is under it: the month is locked ("October 2026 is locked. Its balances are already revalued." when nothing would move; otherwise **Open Month locking** to reopen it), your books are still posting, a currency needs its rate ("Add the GBP closing rate for 31 Oct 2026 first."), or nothing would change. If a rate you picked with **Change** is removed or withdrawn, the page says so and shows the offered one. If a receipt or a new rate changes the figures while the confirmation is open, it isn't posted: you're told "The balances changed since you looked", and **Look again** shows the new figures to check before you post.

Under **Posted runs**, each revaluation shows when it was posted, by whom, the rates and what it moved. **See inputs** shows exactly what it was worked out from.

**What is never revalued, and why**
Buyer money held and buyer charges held (2200, 2210) stay at the rate on the day the money came in: they're money received in advance for a sale, not an amount still to be paid in a foreign currency. Prepayments, advances, land and buildings aren't revalued either. Naira amounts are never revalued.

**Running a month-end again**
A revaluation isn't reversed. If more money came in for that month, or the rate was wrong, run the same date again (after withdrawing a wrong rate and adding the right one): only the difference posts, and both runs are kept. A month that's locked has to be reopened first.

**Revaluing the start of your books**
If your opening balances hold any foreign balance (a foreign bank account or a refund owed in a foreign currency), the **Date** list also offers "At the start, 30 Sep 2026", to bring them to the start's closing rate. That run's other side goes to 3200 *Opening balance equity*, not to profit and loss, because the difference belongs to your old books. Until 3200 is journalled out to retained earnings, the *Opening balance equity* item on *Month locking* stays open. It can be run only while no month after the start is locked.

**How refunds payable reads after a revaluation**
The refund still owed in pounds doesn't change. Its naira on 2220 moves to the month-end rate, so the 2220 ledger shows the refund at its own rate plus the revaluation lines. The *Refunds payable* item on Month locking leaves revaluation entries out, so it still compares each refund at its own rate.

**Realised and unrealised**
A revaluation posts *unrealised* gains and losses (7110) on balances still open. When a foreign refund is paid, the difference against the refund's rate is *realised* (7100). The next revaluation clears what's left of a settled balance, sometimes just a kobo ("Paid in full · clears ₦0.01"), so over a refund's life 7110 comes back to nil and 7100 holds the whole difference.

Revaluing needs Accounting create; reading the page needs Accounting view. Someone who can only read sees the figures and runs, and a missing rate reads "No GBP closing rate yet. Someone in Finance adds it."

**Related**
- [Lock a finished month](month-locking.md)
- [Record a receipt](record-a-receipt.md)
- [Record a refund payment](record-a-refund-payment.md)
- [Check your books: journals, account ledgers and the trial balance](journals-and-trial-balance.md)
- [Start your books](start-your-books.md)
