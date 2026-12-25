# Keep your chart of accounts

The chart of accounts is the list of accounts your books are kept in: bank, buyer money held, revenue, construction costs and the rest. Your group has one chart, shared by every company, and each account is switched on or off per company. Accounting is in early access.

**Open it**
Open **Finance → Accounting** (or choose **Go to Chart of accounts** in Ctrl K). The first time anyone opens it, the chart is copied from the Vento Real Estate template for Nigerian developers, about 60 accounts, and the first page you see in Accounting says "Your chart is ready". Every account starts switched on in every company.

**Read it**
- Accounts are grouped by class: **Assets**, **Liabilities**, **Equity**, **Income** and **Costs**, in code order.
- The code's first digit says the class: 1 assets, 2 liabilities, 3 equity, 4 income, 5 to 8 costs. Codes show on this page only; the rest of Finance uses the names.
- **Control** means only Vento Real Estate's own postings reach the account (buyer money held, Paystack clearing, refunds owed and others).
- "Used for refunds owed to buyers" (and similar) says what Vento Real Estate posts there when the name doesn't already say it. Hover or tab to **Control** or **Revalues** to see what they mean.
- Each bank account has its own account, indented under **Bank: NGN accounts** or **Bank: foreign**, named by bank and the last 4 digits (Wema Bank ··6789). It's on in its own company only. **Revalues** marks foreign currency accounts, revalued at month-end.
- With All companies chosen at the top, the last column says where each account is on: "On in all 4", "Off in Ikoyi Crest Ltd", or "On in 3 of 6" (hover or tab to it to see which are off). Choose one company to see **On** or **Off** for it.
- Search by code or name, pick a class, and use **Active**, **Archived** and **All**.

**Add an account**
1. Click **Add account** (or **Add account to the chart** in Ctrl K).
2. Type a 4-digit **Code**. As you type, the class and type fill in from the first digit, and the page suggests the next free code ("6150 is free", **Use 6150**).
3. Type the **Name**, check the **Class** and **Type**, and click **Add account**. You'll see "6150 Site insurance added". It's on in every company.

A code already in the chart is refused with its owner ("Code 6100 is already used by Marketing."), and a code outside its class's range says which class it belongs to.

**Rename, switch off, archive**
Click **⋯** on the account:
- **Rename** changes the name everywhere, past entries included; **Undo** on the message puts the old name back. Codes never change.
- **Switch off for {company}** (with that company chosen at the top) or **Switch on or off** (with All companies: a tick means on, so untick a company) stops the account being used in that company. **Undo** on the message switches it back.
- **Archive** takes it out of the chart; **Undo** brings it back, or find it under **Archived** and click **Restore**. Past entries keep it.

**Why some accounts can't change**
- Accounts Vento Real Estate posts to (buyer money held, banks, revenue and others) can't be switched off or archived, so the menu leaves those out.
- A bank account's own account is managed from **Finance → Bank accounts**: its ⋯ has **Managed in Bank accounts**.
- An account with money on it in a company can't be switched off or archived there until the money is moved; the message says which company and how much.
- If someone else changed the account while you were looking, you'll see "Someone changed this account. Check it and try again."

**Who can change it**
Adding, renaming, archiving and restoring change the chart for every company, so they need Accounting edit with access to all companies. Switching an account on or off needs Accounting edit in that company. Owners, admins and Finance have Accounting by default; others with Accounting see the chart read-only. People limited to projects don't have Accounting, as the books are kept per company.

**Related**
- [Add the accounts buyers pay into](add-bank-accounts.md)
- [See where the money stands](see-where-the-money-stands.md)
- [Record a receipt](record-a-receipt.md)
