# Post a manual journal

Most entries post by themselves from receipts, refunds and deliveries. For everything else (a prepayment, an accrual, a correction, money lent between your companies) you post a manual journal. Each one posts only after someone else approves it, and a posted journal is never edited: you reverse it instead. Accounting is in early access.

**Start a journal**
1. Open **Finance → Accounting → Journals** and choose the company at the top (or choose **New journal** in Ctrl K).
2. Click **New journal**. Give it a date (today or earlier, after your books start and outside a locked month) and say what it's for.
3. Add the lines: an account, and a debit or a credit. When you pick the account for the last line, the amount that balances the journal fills in for you. **Add line** adds more; **⋯** on a line removes it, with **Undo**.
4. Some accounts ask for more under **Details**: a project, or for **Due from related companies** and **Due to related companies**, the company on the other side.
5. The foot shows the debits, the credits and *Balanced*. Until then it says what's missing, such as "Debits and credits differ by ₦40,000.00."
6. **Save draft** keeps it under the **Drafts** chip so you can finish it later.

**Send it for approval**
1. Click **Send for approval**. You'll see the lines, who approves it ("Needs approval by Finance or Owner") and **Why?**, which starts with what you wrote.
2. Click **Send for approval**. The journal moves to the **Waiting for approval** chip and can't be changed while it waits. **Cancel request** brings it back as a draft.
3. The approver opens it in **Approvals** and clicks **Approve ₦1,250,000.00 journal**. It posts with the next JE number and shows under the **Manual** chip, saying who drafted it and who approved it.

You can't approve a journal you drafted, changed or sent, or the reversal of one you wrote, even if you're allowed to approve journals. If the approver sends it back, or the request expires or goes out of date (a month was locked meanwhile, say), it returns to **Drafts** marked *Sent back*, *Expired* or *Out of date*, with the approver's comment.

Trade payables and Paystack clearing need a reason and someone with Accounting approve. Buyer money held and the other accounts tied to sales and deliveries can't take a manual line: use the receipt or refund.

**Reverse a journal**
1. Open the posted journal and choose **⋯ → Reverse journal**.
2. Pick the **Date** (today, or an earlier day on or after the journal's own date) and say why in **Reason**.
3. Click **Send for approval**, check what's being reversed, and send it. The journal says "Reversal waiting for approval by Aisha Bello" until it's decided, with **Cancel request** for you.
4. Once approved, a mirror entry posts on the day you picked with the same lines the other way round. The original says "Reversed by JE-0240 on 9 Jan 2027" and the mirror "Reverses JE-0231 of 12 Dec 2026"; each number opens the other.

Reversing a journal with a line on trade payables or Paystack clearing also needs Accounting approve.

Only manual journals are reversed here. Entries from receipts, refunds and other records are reversed from the record itself. A reversal can't itself be reversed: post a new journal instead.

**Check money owed between your companies**
Between companies is in early access.
1. Open **Finance → Accounting → Between companies** (or **Go to Between companies** in Ctrl K).
2. Each pair, "Vento Homes Ltd and Victoria Gardens Dev. Ltd", shows what each company's own books say as at the day you pick: Vento Homes Ltd, *due from Victoria Gardens Dev. Ltd*, ₦570,000,000.00. The badge says *Agrees* when both books say the same, *Differs by ₦2,500,000.00* when they don't, or *Can't compare yet* while one company's books haven't started.
3. Click an amount to open that company's ledger for the account. The ledger's closing is the account's whole balance, so it can be more than the pair's figure when the company deals with several of your companies.
4. Choose a company at the top to see only its pairs, or **Show all companies**.

These are each company's own books, not consolidated. Companies whose books haven't started are named under the pairs, with **Start the books** if you can start them. A balance on Due from or Due to related companies that doesn't name the other company, from your opening balances or from before the company was required, can't be counted in any pair: the page lists it so you can check it against the other company's books by hand. If a pair involves a company you don't have access to, the page says how many without showing their figures.

**Who can do what**
Owners, admins and Finance can draft, send and reverse journals by default; approving needs Accounting approve, and the approval rule decides who. Between companies shows only pairs where you can see both companies.

**Related**
- [Check your books: journals, account ledgers and the trial balance](journals-and-trial-balance.md)
- [Start your books](start-your-books.md)
- [Keep your chart of accounts](chart-of-accounts.md)
