# Match money Vento Real Estate couldn't place

*Unmatched money in* holds Paystack payments, and bank statement credits, that Vento Real Estate couldn't place on a buyer's sale for certain. Nothing in it is guessed. Each one keeps its reason until someone in Finance matches it to a sale. Paystack payments are held in suspense meanwhile; statement credits stay off the books until they're matched. Paystack and bank statements are in early access.

**Open it**
- **Finance → Receipts → Unmatched money in · 2**. The button shows only while payments wait there.
- Or the first item in your Finance queue on Home: "2 payments in Unmatched money in · ₦650,000.00" → **Review payments**.
- Or search for **Go to Unmatched money in**.

The list shows the oldest first, 25 a page, with when it was received, the payer, the amount and the reason. Pick a reason in **Reason** to see only those. **Open** shows what still waits; **Matched** shows payments matched to a sale, with their receipts; **Closed** shows foreign money refunded in Paystack; **Cleared** shows money that wasn't a buyer's, cleared with an approved journal. Click a payment to see what happened and what to do: when it was paid, how, the payer and narration Paystack gave, the buyer and sale when known, and the Paystack reference with **Copy**. It follows the company picked in the top bar.

**Each reason and what to do**
- **Unknown account**: paid into an account that isn't one of your buyers' own accounts. Find out who paid from the payer and narration.
- **Not from a payment link**: a card payment that didn't start from a Vento Real Estate payment link, so it names no sale. Check it in Paystack.
- **Not in naira**: Paystack took another currency. Vento Real Estate takes naira only through Paystack. Refund it in Paystack, then close it here.
- **Amount differs**: Paystack confirmed a different amount from the one asked for, so nothing was guessed. Check it in Paystack.
- **Payment link differs**: the payment's reference and the payment link Paystack names don't match. Check it in Paystack.
- **No open sale**: the buyer paid, but has no open naira sale in this company to take it.
- **Sale closed**: the sale was cancelled, ended for default or lapsed before the payment arrived ("SUB-0098 was cancelled on 12 Dec 2026.").
- **Month locked**: paid in a month that's locked ("Paid on 28 Oct 2026, and October 2026 is locked."). It's held in suspense from the first open day.
- **Before the books start**: paid on or before the day the company's books start, so it's in the opening balances already, not suspense.
- **Receipt reversed**: a receipt Paystack made was reversed for the wrong sale, the wrong amount or another reason, so the money is back here to match again.

**Match a payment to a sale**
1. Click the payment. **Find buyer** starts with the buyer's or payer's name Paystack gave, when there is one.
2. Type the buyer's name, phone, unit or SUB number, and pick the sale. Only the company's open naira sales are offered.
3. Check where the money goes: what each instalment gets, oldest due first, any credit left on the sale, and the line under it ("Moves ₦2,479,167.00 from suspense to Adaeze Okonkwo's money held · dated 31 Dec 2026").
4. Click **Match and issue receipt ₦2,479,167.00**.

You'll read "RCT-0212 issued to Adaeze Okonkwo · emailed to a•••@gmail.com", with **Open receipt**, and the next payment opens. The receipt is an ordinary receipt on the sale, recorded by you, and the buyer is emailed its PDF as usual. Its page in Vento Real Estate says "Matched from Unmatched money in by Aisha Bello"; the buyer's PDF says only "Recorded by Aisha Bello", as for any receipt you record. The payment moves under **Matched**.

The receipt is dated the day the money reached the books: the day Paystack was paid, or later when that month is locked, the sale started later, or the money came back here after a reversal. When that's later than the day they paid, the receipt's page, its PDF and the buyer's email say "Paid 28 Nov 2026 through Paystack". For money paid before the books start, the line reads "from opening balance equity": your accountant moves it from there with one journal, and the checklist shows it until they do.

If someone changes the sale while you're looking, you'll read "SUB-0142 changed since you looked. Check the allocation again." and the preview updates. If someone else matched the payment first, you'll read who did and when; nothing is recorded twice.

**Leave one for later**
Click **Leave for later**, write a short note ("Asked the bank for the sender's account") and click **Save note**. The payment stays open, with "Left for later by Aisha Bello · 31 Dec 2026" and your note, and it stays on the month-end checklist. Don't type a buyer's personal details in the note.

**Close money that isn't in naira**
Money in another currency can't be matched. Refund it in Paystack first, then click **Close · refunded in Paystack**, say what you did in the note and click **Close payment**. Closing is final and posts nothing. It moves under **Closed**.

**Paystack and Bank statements**
With bank statements on, the page has two tabs: **Paystack** (where it opens) and **Bank statements**, the credits from your imported statements that the rules couldn't place, oldest first, with **Open** and **Matched**. Click a line to **Find buyer**, **Leave for later** or mark it **Not buyer money**, as on the statement itself ([Match a bank statement](match-bank-statement.md)). Bank statement lines aren't in suspense: they aren't in the books until they're matched.

**Money that isn't a buyer's**
A Paystack payment that isn't from a buyer (a vendor's refund, a staff payment, a mistake): click **Not buyer money** → **Clear with a journal**. The journal opens with its first line fixed: it takes the payment's amount out of suspense. Add the account it belongs to and a description, and **Send for approval**. Once someone else approves it, the payment moves under **Cleared** ("Cleared with JE-0262 by Tunde Ola · 3 Jan 2027"). If that journal is reversed, the payment comes back to **Open**. You need Accounting to clear a payment; only one clearing journal can wait on a payment at a time.

**When a matched receipt was wrong**
Reverse the receipt as any receipt ([Reverse a receipt](reverse-a-receipt.md)). For *Wrong subscription*, *Wrong amount* or *Other*, once it's approved the money goes back to **Open** here, ready to match again. The same goes for a receipt Paystack recorded by itself: reversed for one of those reasons, it comes back as *Receipt reversed*. For *Payment recalled by the bank*, *Recorded twice* or *AML review*, the money doesn't come back here.

**Who can match**
Anyone who can create in Finance for the company. Matching needs no approval; the reversal, which does, is how a wrong match is undone.

**In the books**
Once the company's books have started, each payment here, except payments not in naira and those before the books start, is posted to suspense against the company's Paystack account, so the cash is counted. Matching moves it from suspense to the buyer's money held. With Accounting, **Open journal** on the payment shows the entry. At the month end, *Unmatched money in* on the checklist lists what's still open.

**Who can see it**
Anyone who can view Finance for the company can see the list. Members limited to projects don't see it.

**Related**
- [Get paid through Paystack](paystack-payments.md)
- [Reverse a receipt](reverse-a-receipt.md)
- [Lock a finished month](month-locking.md)
- [Start your books](start-your-books.md)
- [Match a bank statement](match-bank-statement.md)
