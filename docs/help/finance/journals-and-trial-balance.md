# Check your books: journals, account ledgers and the trial balance

Every receipt, refund, reversal and delivery posts to your books by itself once a company's books have started. Under **Finance → Accounting** you can find any entry, follow an account line by line, and check that debits equal credits. Accounting is in early access.

**Pick a company**
The books are kept per company. With All companies chosen at the top, Journals, Account ledger and Trial balance first show a card per company with where its books stand; click one. If you only have one company you go straight in.

**Find an entry**
1. Open **Finance → Accounting**. On a computer it opens on **Journals** (or choose **Go to Journals** in Ctrl K).
2. Type a receipt, subscription, goods received or entry number in the search: RCT-0031, SUB-0142, GRN-0003 or JE-0214. Names and other words aren't searched; the page says so.
3. Pick a period (This month, Last month, Year to date, Since the books started, or your own dates), a source (Receipts, Refunds, Goods received, Opening balances) and the order: **Entry date** or **Order posted**.
4. Click an entry. It shows *Balanced*, where it came from ("From receipt RCT-0031" with **Open receipt**), who posted it or "Posted automatically", and its lines with debit and credit. In Ctrl K you can also type "JE-0214" to open it in the company you've chosen.

**Reversals**
A reversed receipt keeps its entry and gets a mirror on the day it was reversed. The original says "Reversed by JE-0230 on 9 Jan 2027" and the mirror "Reverses JE-0214 of 12 Dec 2026"; each number opens the other. A receipt from before the books started was already in the opening balances, so its reversal is a new entry that says so. "Posted together with its reversal" means a receipt was reversed while the books were still catching up, so both posted at once.

**Follow an account: the account ledger**
1. Open **Account ledger** (or click an account on an entry's line, a trial balance row, **View ledger** in the chart's or Bank accounts' **⋯** menu, or **Go to Account ledger** in Ctrl K).
2. Pick the **Account** by code or name. Archived accounts and accounts switched off in the company are marked; their history is still there.
3. Pick the period. You'll see the opening, the period's debits and credits, and the closing, then every line oldest first with the balance after it ("₦612,480,150.00 Dr").
4. Lines come 50 a page. Each page after the first starts with "Balance brought forward", the balance after the line before it. When a new financial year starts between that line and the page's first, a row under it says so, as it does between any two lines. **Latest** jumps to the newest lines.

The running balance is the same however you page through it, and the closing equals the trial balance's for that day.

**Check the trial balance**
1. Open **Trial balance** (or **Go to Trial balance** in Ctrl K). It shows every account with a balance as at today: opening, debits, credits and closing, grouped into Assets, Liabilities, Equity, Income and Costs.
2. Change **As at** for another day, **This month** to see only the month's movement, and **Show accounts with no balance** to list every account.
3. The foot gives the closing debit balances and the closing credit balances, one under the other, and says *Debits equal credits*. As at a day before your books in Vento Real Estate start, the page says when they start instead.
4. Click an account to open its ledger for the same days.

The opening is at the start of your financial year, or of the month with **This month**. When the books started inside that period, the opening is on the books' first day ("Opening at 1 Dec 2026, the books' first day") so your opening balances are in it.

**The financial year**
Income and costs start again at zero at the start of each financial year, and the earlier years' result shows inside retained earnings ("Includes ₦X result of earlier years"). Nothing is posted for this: the reports work it out when you open them. On an account ledger that crosses the year start, a quiet line marks where the balance starts again. Your financial year is set in **Settings → Organization** and can't change once any company's books have started.

If opening balance equity still has a balance, the trial balance marks it: it should be nil once your opening balances are right.

**Export**
**Export CSV** on the account ledger and the trial balance downloads the figures for your spreadsheet or outside accountant. It needs Accounting export and two-step sign-in. One export holds up to 50,000 lines; for more you'll see "Narrow the dates to export. This period has 64,210 lines." Pick a shorter period and export each part.

**Bank balances and Cash**
Once a company's books have started, **Finance → Bank accounts** shows each account's balance and each company's total. Foreign accounts show their own money and the naira at the rates each amount was booked at ("£168,450.00 · ₦330,162,000.00 at booked rates") until the month-end revaluation. The **Cash** tile on the Finance overview adds them up and opens Bank accounts; it names companies whose books haven't started, which it leaves out. Cash is company money, so with a project picked Home says "Cash is per company. Clear the project to see it."

**While the books catch up**
Right after the books start, Vento Real Estate posts every record since the start date. Until it's done the pages say "Still posting records since 1 Dec 2026 · 120 of 214. Figures will change until it's done." If posting stops on a record it can't post, you'll see which one and how many are missing; **Open Books settings** to fix it.

**Who can see it**
Owners, admins and Finance have Accounting by default; others need Accounting view. People limited to projects don't have Accounting, as the books are kept per company. Anyone with Finance view sees bank balances and Cash.

**Related**
- [Post a manual journal](manual-journals.md)
- [Start your books](start-your-books.md)
- [Keep your chart of accounts](chart-of-accounts.md)
- [See where the money stands](see-where-the-money-stands.md)
- [Reverse a receipt](reverse-a-receipt.md)
