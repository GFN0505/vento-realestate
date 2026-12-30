# Record a WHT remittance

Once you've paid a month's WHT to the NRS or a state tax office, record it on **Taxes**. Vento Real Estate works out the amount from the bill payments, posts it to the books and issues a credit note for each payment it covers. Taxes is in early access.

**Before you start**
- Pay the tax office first, on its portal or at the bank, and keep its receipt reference.
- You need Finance create. There's no second approval: the remittance records what was already paid.

**Record a remittance**
1. Open **Finance → Taxes** (or **Record WHT remittance** in ⌘K, Ctrl K). It opens on the earliest month with WHT left to remit. Pick the company at the top, and use the arrows beside the month to move between months.
2. Each tax office has a card, such as "WHT to NRS · ₦892,000.00 · 2 payments · 2 vendors" with its due badge. Click **Record remittance**. Finance's Home also lists "Remit December WHT · ₦892,000.00 to the NRS" in *Your queue* from 7 days before the due date, with **Record remittance**.
3. The sheet "Remit WHT to the NRS" shows the amount first: "₦892,000.00 from 2 payments to 2 vendors", for payments up to the **Paid on** day.
4. **Paid on** is the day the tax office was paid (today unless you change it). A different day works the amount out again for that day.
5. Pick the **From account**: one of the company's naira bank accounts, with what the books show.
6. Type the **NRS receipt reference** (for a state, such as "Ogun State IRS receipt reference"). Add a note if you like.
7. Click **Record ₦892,000.00 remittance**. You'll see "December WHT to the NRS recorded · ₦892,000.00 · 2 credit notes ready" with **Email credit notes**.

The card now reads "Remitted 15 Jan 2027". Under it, the remittance shows the amount and day, the account, the reference, its journal entry and who recorded it, then its credit notes ("WHT-CN-0001 to WHT-CN-0002"). The entry takes the WHT off what's owed to the tax office for each vendor and takes the amount out of the bank. To send the notes, see [Email and download WHT credit notes](wht-credit-notes.md).

You can't type the amount: a remittance always covers whole payments. Check it matches the tax office's receipt before you record.

**Due dates**
WHT to the NRS is due on the 21st of the month after the payments. WHT to a state tax office is due on the 30th (the month's last day in February), one day for every state for now. Until your accountant confirms these rules, Taxes says "Due dates aren't confirmed by an accountant yet." The badge reads "Due 21 Jan 2027", "Due in 5 days" (amber) in the last week, "3 days overdue" (rose) after it, and "Remitted 15 Jan 2027" or "Remitted 4 days late" once paid. A weekend or public holiday doesn't move the date. With no due-date rule the card says so ("No due-date rule for state WHT in January 2027. Ask Vento Real Estate support."), and you can still record the remittance.

**Who receives it**
Each tax office has its own card and its own remittance: the NRS for WHT from companies and from anyone outside Nigeria, and a person's state tax office for people in Nigeria ("WHT to Ogun State IRS").

**Payments recorded later**
A remittance covers the month's payments with WHT that aren't remitted yet and were paid on or before its **Paid on** day. A payment recorded after it is left to remit, even one dated earlier in the month: the card reads "1 of 4 payments left to remit" and "1 payment recorded after the remittance of 15 Jan 2027", with **Record remittance** for what's left. That remittance covers only those payments, with new credit notes.

**Earlier months**
Earlier months that still have WHT to remit show under *Earlier months to remit* ("November 2026 · ₦300,000.00 · overdue", rose when overdue). Click one to open it.

**When it won't record**
- **A payment reversal is waiting:** "A reversal of the 12 Dec 2026 payment on BILL-0002 is waiting for approval. Decide it before remitting December's WHT." with **See the request**. The card says so too.
- **The date:** **Paid on** can't be after today, before the month's first day ("Date it on or after 1 Dec 2026: December's WHT can't be remitted before December."), in a locked month, or before the company's books start. The month the WHT is for may be locked; only the day you paid must be open.
- **Nothing left:** "Nothing is left to remit to the NRS for December 2026 on or before 15 Jan 2027."
- **Someone recorded a payment meanwhile:** "December's WHT to the NRS changed since you opened it: ₦932,000.00 from 3 payments now. Check and record again." If your connection drops, try again: the same remittance is never recorded twice.
- **More than the books show** in the account: an amber line, but you can still record.

What you typed stays when the sheet refuses.

**See the payments and export the schedule**
**Show payments** lists the payments behind a card, with the chips **All**, **Left to remit** and **Remitted**: the day paid, the bill, the vendor and their TIN, each line's category and rate, the base, the WHT and its credit note.

⋯ **Export schedule** downloads the month's schedule for that tax office as a CSV file, which opens in Excel (Finance export; up to 50,000 lines). It has one row per WHT line: vendor, vendor TIN, payment date, bill, invoice, category, base, rate, WHT and, once remitted, the date, reference and credit note. A person's TIN shows as its last 4 (••••4821); your accountant completes it on the tax office's portal.

**Elsewhere**
- The Finance overview's **Taxes due next** shows the next WHT due ("WHT to NRS by 21 Jan 2027", rose "WHT to NRS overdue since 21 Dec 2026") and opens Taxes on that month.
- A bill's toast says when its WHT is due ("BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS, due 21 Jan 2027"), and its page shows *WHT remitted* and *Credit note* once remitted.
- A payment whose WHT is remitted can't be reversed. If the remittance is what's wrong, see [Reverse a WHT remittance](reverse-a-wht-remittance.md).
- A company with WHT still to remit can't be archived until it's recorded here.
- Month locking's checklist has *WHT ready to remit* and *WHT payable*. See [Lock a finished month](month-locking.md).

**Related**
- [Email and download WHT credit notes](wht-credit-notes.md)
- [Reverse a WHT remittance](reverse-a-wht-remittance.md)
- [Pay a bill and keep back WHT](pay-a-bill.md)
- [WHT on bill payments](wht-on-bill-payments.md)
