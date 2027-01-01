# Match a bank statement

After you import a statement ([Import a bank statement](import-bank-statement.md)), each line waits on the statement until it's matched to what's in your books. Nothing is guessed: Vento Real Estate only proposes a match when it's certain, and a person confirms every one.

**Open a statement**
Right after the import, or **Finance → Bank accounts** → **Open statement** under the account, or ⋯ → **Statements**. The top reads "Wema Bank ··6789 · 1–31 Dec 2026 · 42 lines · imported 09:14 by Aisha Bello", with the balance check under it.

**The tabs**
- **Exact**: lines placed for certain. *Already recorded · RCT-0031*: a receipt for the same amount into this account within 3 days (with the same reference, when both have one). *Paystack settlement · 2 Jan 2027*: a Paystack payout for the same amount into this account within 2 days. *Exact · SUB-0142 · instalment 4*: the narration names the sale (SUB-0142, or its payment reference SUB0142G), and the amount is the next instalment's balance or everything due that day, the amount to send on the buyer's documents.
- **Check**: lines the rules aren't sure of, with the reason: two receipts that could be it, a receipt held for AML review, a sale paid a different amount, a payment reference whose last letter doesn't match the sale (often a mistyped digit that names another buyer), a cash deposit, a foreign account, a sale that's closed.
- **Unmatched**: money in the rules found nothing for. These also wait in **Finance → Receipts → Unmatched money in → Bank statements**.
- **Debits**: money out.
- **Done**: everything matched, with what it became.

**Confirm the exact matches**
Click **Confirm 31 exact matches · ₦96,400,000.00**. You'll see "Confirming 25 of 31…" and then "31 matched · 2 receipts issued and emailed". A line that was already recorded is linked to its receipt, and nothing posts again. A line with a SUB number becomes an ordinary receipt on that sale, allocated oldest due first and emailed to the buyer. If a line changed while you were looking, it's skipped with the reason and stays on the page. To confirm one line, click **Confirm** on it.

**Check lines**
Click **Review** on the line. Its sheet shows what the bank said (date, narration, reference, balance) and what could be it:
- **Link to RCT-0031** when the money is a receipt already recorded. Pick the right one when two could be it.
- Otherwise the sale, the allocation (what each instalment gets) and "Receipt dated 1 Jan 2027" → **Match and issue receipt ₦10,000,000.00**. Untick **Email the receipt to the buyer** if you'll send it yourself.
- A cash deposit at a branch is recorded as cash, so the AML cash limits apply and it may be held for review.
- A foreign-currency account asks for the rate, its source and date.
- A Paystack payout that landed in another of your accounts: change *Settles to* in Paystack, then move it with a journal.

**Unmatched lines**
- **Find buyer** starts with the name in the narration. Type the buyer's name, phone, unit or SUB number, pick the sale, check the allocation and click **Match and issue receipt**.
- **Leave for later**: write a short note and click **Save note**. The line stays open with your note.
- **Not buyer money**: interest from the bank is a bank item; anything else, such as a vendor's refund, is cleared with a journal (see below).
- Recorded the receipt somewhere else meanwhile? Open ⋯ and click **Check again**: "Checked again · 1 line changed", and the line is linked to it.

**Bank items: charges, interest and WHT**
On a debit click **Record bank item**; on an interest credit click **Not buyer money**. Each template says what it posts ("Records ₦2,350.00 bank charges from Wema Bank ··6789 on 1 Jan 2027"); WHT or interest is picked first when the narration says so. Click **Record ₦2,350.00 bank charges**: "Bank charges recorded · JE-0262". Bank items post at once with no approval, because the statement is the evidence. You need Accounting to record them; otherwise the sheet says "Ask someone with Accounting to record this."
- *Bank charges* go to bank charges (6400), with any VAT the bank added. Your accountant can move recoverable VAT to input VAT with a manual journal.
- *Interest received* goes to interest income (4300).
- *WHT deducted by the bank* goes to WHT receivable (1310), to claim against your company income tax.
- A wrong bank item is corrected with a manual journal.

*For your accountant to confirm* (early access): under the Nigeria Tax Act 2025, whether the VAT inside bank charges is recoverable for your company (Release 1 posts it all to 6400; move it to 1320 with a manual journal where it is), and that WHT the bank deducts from interest is recoverable (Release 1 posts it to 1310).

**Clear with a journal**
For money that isn't a buyer's and isn't a bank item (a vendor's refund, a loan, a transfer between your companies), click **Not buyer money** → **Clear with a journal**. The journal opens with the bank line fixed ("This line clears the money. Add where it belongs."). Add the account it belongs to, a description, and **Send for approval**. The line shows "Clearing journal by Aisha Bello, waiting for approval"; once someone else approves it, the line is matched. If the journal is reversed later, the line comes back to match again: a credit to **Check**, a debit to **Debits**.

**The balance check**
"Agrees with the bank" when the statement's closing balance equals the account's balance in your books on the statement's last day. "Differs by ₦45,000.00" shows the bank's and the books' figures and what's left: lines to match and debits to record. Lines on or before the day your books start are in the opening balances and are only linked. When a line's month is locked, its receipt or bank item is dated the first open day ("dated 1 Jan 2027 because December 2026 is locked"), and the check counts it. The month's checklist has a **Bank statements** item that uses this check ([Lock a finished month](month-locking.md)).

**When a match was wrong**
Reverse the receipt as any receipt ([Reverse a receipt](reverse-a-receipt.md)). For the wrong sale, the wrong amount, another reason or recorded twice, once it's approved the line comes back to **Check** to match again.

**Related**
- [Import a bank statement](import-bank-statement.md)
- [Match money Vento Real Estate couldn't place](unmatched-money-in.md)
- [Post a manual journal](manual-journals.md)
- [Lock a finished month](month-locking.md)
