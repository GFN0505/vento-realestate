# Start your books

Starting a company's books tells Vento Real Estate where your old books end. You pick the month-end your old books close on, bring in their closing balances, and send them for approval. Once approved, everything recorded since then posts to the books by itself. Each company is started once, and Accounting is in early access.

**Open Books settings**
Open **Finance → Accounting → Books settings** (or choose **Go to Books settings** or **Start the books** in Ctrl K, or **Start books** on the setup checklist). Pick the company. You'll see two things to check, then **Opening balances**.

**1. Pick the start**
- **Books in Vento Real Estate start after** is the last day in your old books, always a month-end before today. It's filled in for you: the month-end before the company's first receipt in Vento Real Estate ("Pre-filled: the month before the first receipt (RCT-0001 on 3 Dec 2026)"). Receipts on or before this day are already in your old books.
- **VAT on costs**: **Add to the cost** if the company sells only land or buildings, so VAT you pay can't be claimed back; **Claim back** if it has taxable sales.
- **Small company for WHT** (with bills): turn it on when your accountant confirms the company is a small company under the Nigeria Tax Act. It decides whether the company deducts WHT from vendors; see [WHT on bill payments](wht-on-bill-payments.md).
- Click **Save**. If you go straight to **Start opening balances**, anything unsaved (the start, VAT on costs) is saved for you.

The start can change until the opening balances are sent. After that it says "Fixed because the books have started." Until a start is saved, the opening balances page can't take lines and links back to Books settings.

**2. Bring in the opening balances**
On **Opening balances**, two groups of lines make up the balances at the start.

*Worked out by Vento Real Estate.* Four lines come from your own records and can't be typed: buyer money held (from the receipts on or before the start, per sale), buyer charges held, refunds payable and goods received not billed. Click one to see the sales or deliveries behind it.

*From your old books.* Everything else, from your accountant's trial balance:
- **Import trial balance**: choose the Excel or CSV file (up to 2,000 rows). Check which column is the account code, the project, debit and credit (or one signed amount), then click **Import lines**. Your file stays on your device; only the columns you map are sent. Every row is checked first, and any row with a problem is listed by row number ("Row 14 · Account code: 6150 isn't in the chart of accounts.", "Row 3 · Project: 1420 needs a project"). A row with amounts but no account code is a problem too; only a row that says Total is left out. Nothing is saved until every row is clean. Amounts in one column can be signed, bracketed or end in Dr or Cr.
- An import replaces **all** the typed lines, the ones you typed by hand included. When there are lines already, you're asked first, with the counts: "Replace 2 typed lines with 3 from the file?".
- **Add line**: pick the account, **Debit** or **Credit**, and the amount. Construction in progress needs its project; amounts due to or from a related company need the other company. A foreign bank account's balance is typed in its currency with the rate, its source and date, and the line shows what it posts in naira. Press **Add line** again for the next one, then **Done**.
- Your file's own rows for the four worked-out accounts are left out, with your old books' figure shown under the line. Any difference stays on opening balance equity for your accountant to clear.
- **⋯** on a line has **Edit** and **Remove** (with **Undo**).

Accounts Vento Real Estate posts to itself, such as trade payables, aren't offered. One exception: if the company takes Paystack payments, its own Paystack line (*1180-01 Paystack · Victoria Gardens Dev. Ltd*, under Paystack clearing) is offered, so you can type the money Paystack was holding and hadn't paid out to your bank on the start day. Leave it out and the month-end checklist's *Paystack clearing* differs by that amount.

**3. Balance and send**
The foot of the page shows the debits and credits. Until they match it says "Debits and credits differ by ₦3,500,000.00." and **Send for approval** stays off (on a phone it says "Differs by ₦3,500,000.00" and shows the next step only). Click **Put the difference on opening balance equity** to balance them, or fix the lines.

Click **Send for approval**. **Why?** is filled in for you ("Opening balances at 30 Nov 2026 from the old books"); change it if you like, and click **Send for approval** again. While it waits:
- Nothing dated on or before the start can be recorded for the company. A receipt, refund payment or ending dated then is refused under its date, with everything you typed kept: "Books for Victoria Gardens Dev. Ltd in Vento Real Estate start on 1 Dec 2026. Date it later, or ask your accountant to adjust the opening balances."
- The lines can't change. **Cancel request** brings them back to change and send again ("You cancelled the request."). If the approver sends them back, their note shows at the top.

If you're the organization's only owner, there is nobody to ask: you're asked to confirm the amount, and the books start at once.

**4. Approval and the catch-up**
The owner approves from **Approvals**, confirming once: "Start Victoria Gardens Dev. Ltd's books? Posts ₦5,500,000.00 of opening balances dated 30 Nov 2026." The opening balances post as one entry on the start date ("Books started for Victoria Gardens Dev. Ltd · posting 214 records since 1 Dec 2026"), and the page says "Posted as JE-0001 on 24 Dec 2026, approved by Tunde Bakare". Then every receipt, reversal, refund and delivery dated after the start posts once, in date order: Books settings shows "Posting records since 1 Dec 2026 · 120 of 214" until it's done. You can keep recording receipts meanwhile.

If the catch-up stops on a record it can't post, it says which and why ("Posting stopped at receipt RCT-0057: 1100-01 Wema Bank ··6789 is switched off for Victoria Gardens Dev. Ltd."). Fix it, then click **Try again**.

**Adjust later**
Found something missing? On Books settings or Opening balances click **Adjust opening balances** (or choose it in Ctrl K), add the lines that correct it (they must balance), and send them for approval. They post on the start date ("Opening balances adjusted for Victoria Gardens Dev. Ltd"). You can adjust until a month is locked.

**Who can do it**
Owners, admins and Finance have Accounting by default. Changing Books settings and opening balances needs Accounting edit in that company; others with Accounting see them read-only. The owner approves unless your approval rules say otherwise.

**Related**
- [WHT on bill payments](wht-on-bill-payments.md)
- [Keep your chart of accounts](chart-of-accounts.md)
- [Approve or reject a request](../getting-started/approve-or-reject-a-request.md)
- [Record a receipt](record-a-receipt.md)
