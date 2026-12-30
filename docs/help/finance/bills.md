# Record and approve a bill

A bill is a supplier's or contractor's invoice to one of your companies. Record it from the purchase order the goods came in on, or with lines of your own. Once someone in Finance approves it, it goes into the books and shows in what you owe. Then record what the bank paid the vendor, with WHT kept back, and once that WHT is paid to the tax office, record the remittance on **Taxes**, which issues the vendor's credit note. Bills are in early access.

**Before you start**
- The company's books must have started. Bills post to the ledger, so until the opening balances are approved, New bill says "Start Victoria Gardens Dev. Ltd's books first." with **Open Books settings**. See [Start your books](start-your-books.md).
- Recording a bill needs Finance create. Approving one needs Finance and an approval rule that names you.

**Record a bill from a purchase order**
1. Open **Finance → Bills** and click **New bill** (or **New bill** in Ctrl K). You can also open a received purchase order and choose ⋯ **Record bill**, which skips to step 4.
2. In **Who sent the invoice?**, type the vendor's name and pick them. Their tax facts show under the name, such as "Company · TIN ••••0001 · VAT registered". An amber "No TIN" means WHT on their bills will be doubled until a TIN is added.
3. Pick the purchase order, such as **From PO-0007** "800 of 2,000 bags not billed". Only purchase orders with goods received and not yet billed are offered.
4. Each line fills with what's received and not billed, at the PO rate: "Received 2,000 · billed 1,200 · available 800". Change the quantity if the invoice is for less. You can't bill more than was received: "Only 800 bags are received and not billed on PO-0007."
5. Type the invoice: its **Invoice number**, **Invoice date**, **Due date** (30 days later unless you change it) and **Invoice total, with VAT**. **Booked on** follows the invoice date; it's the day the bill goes into the books.
6. Click **Attach invoice** and choose the PDF or a photo of it.
7. Click **Save draft** to finish later, or **Send for approval**, say why, and send. The bill now reads "Waiting for approval by …" with **Cancel request**.

**Record a bill without a purchase order**
After picking the vendor, click **Add lines without a PO**. Each line is one of:
- **Project cost**: a project, its phase and what kind of cost it is (construction, professional fees or infrastructure). It goes to that project's cost.
- **Account**: an account from your chart of accounts (shown to people who can open Accounting).
- **Invoice from the old books**: see below.

Click **Add line** for more lines, and type each one's description and amount.

**What "received and not billed" means**
When goods are received on a purchase order, their value at the PO rate goes into the books as *goods received not billed*. The bill clears it, delivery by delivery, at the value each delivery was received at. Month locking checks that this agrees, and lists deliveries over 60 days old that no approved bill has cleared.

**A price different from the PO**
If the invoice charges a different rate, type it in **Rate**. The line turns amber ("₦9,900.00 a bag · PO says ₦9,800.00"), and the approver sees it too. The difference goes to the project's cost, not to an expense.

**VAT on costs**
Each line has VAT at the standard rate, or **No VAT** with a reason (for a vendor who isn't VAT registered, for example). An invoice from the old books has no VAT: it's already in your opening balances. What happens to the VAT depends on the company's **VAT on costs** in Books settings:
- **Add to the cost** (the usual choice for developers, whose sales of land and buildings are VAT-exempt): the VAT goes into the project's cost.
- **Claim back**: the VAT goes to input VAT you can claim.

The bill keeps the choice in force when it was sent. If someone changes VAT on costs while a bill waits, its approval is refused ("VAT on costs changed since this was sent. Send it again.") and it goes back to draft, so a bill never posts a VAT choice its approver didn't see.

**The invoice total and rounding**
As you type the invoice total, the footer checks it against the lines:
- "Matches": they agree.
- "Differs by ₦0.40 · posted as rounding": under ₦1.00 is the vendor's rounding, and it posts on its own line.
- "Differs by ₦500.00": ₦1.00 or more doesn't agree, and the bill can't be saved until the lines or the total are fixed.

The same invoice number from the same vendor can't be recorded twice, even typed with different spaces, dashes or capitals: "bua inv 50001 from BUA Distributors Ltd is already recorded as BILL-0001."

**Invoices from the old books**
A supplier's invoice that was unpaid when your books started is already in your opening balances, as accrued expenses (2110). Record it with an **Invoice from the old books** line, so it isn't counted twice. The line shows how much is left on accrued expenses ("₦3,000,000.00 on accrued expenses"); it's only offered while some is left. Bills can't clear more than the company's accrued expenses hold, so when you type the opening balances, keep accrued expenses to suppliers' unpaid invoices.

**Dates**
The invoice date is the vendor's. The day the bill is booked must be after your books' start and not in a locked month. If the invoice date is in a locked month, **Booked on** moves to the first open day and says why ("November is locked, so this bill is booked on 1 Dec 2026"). The bill keeps the vendor's invoice date either way.

**Approve or send back a bill**
1. The approver opens the request in **Approvals** (chip *Bills*). It shows the vendor, the lines, the deliveries it clears (such as GRN-0003), any rate other than the PO's, what happens to the VAT, and the WHT preview.
2. Click **Approve ₦21,070,000.00 bill**. The toast says "BILL-0001 approved · JE-0215 posted". The bill moves to **To pay**, its page shows the journal entry, and the entry's **Open bill** comes back to it.
3. Or **Reject** it with a comment. The bill comes back as a draft with the comment in a note; fix it and click **Send again**.

Whoever recorded or last changed a bill can't approve it. Approval follows your organization's **Approval rules**: by default, anyone with the Finance or Owner role.

**Void a bill**
On the bill, choose ⋯ **Void bill** and say why.
- A draft or a waiting bill is set aside at once: click **Void BILL-0001**. Nothing was posted, so nothing is reversed.
- An approved bill is already in the books, so its void needs someone else's approval. The sheet says who approves it; click **Send for approval**. The bill shows **Void waiting for approval** with your reason, and stays approved until it's decided; **Bills** shows *Void waiting* under its Approved badge. **See the request** opens it, and **Cancel request** withdraws it. You can't approve your own request. If nobody else can approve it, the sheet says so and nothing is sent; an owner can add another approver to the rule from there.
- Whoever can approve it sees **Void waiting for your approval** on the bill, with **Review void**. When they click **Void ₦2,107,000 bill**, the bill is void and the opposite entry posts that day. The goods it cleared are open to bill again. If the bill changed, was paid, the month was locked, an account on its entry was switched off, or you lost access to its company meanwhile, the request expires and says why; ask again once it's sorted.
- A rejected or expired void stays on the bill as a note (who rejected it and their comment, or why it expired) until it's asked again. The bill stays approved and in the books. A void you cancel leaves no note, only a line in **History**.

A void bill keeps its number and shows struck through under **All**. A bill with a payment on it can't be voided; once every payment is reversed it's approved again, and can be. Who approves a void follows **Approval rules** (*Void an approved bill*: anyone with the Finance or Owner role by default).

**WHT on a bill**
Each line has a **WHT category**, filled in from the vendor: building construction for a contractor, supply of goods for a supplier. Change it if the work is something else; pick **None** for goods the vendor makes itself.

The bill page shows a preview, such as "WHT about ₦392,000.00 · 2% supply of goods" and "To pay after WHT about ₦20,678,000.00". It's only a preview: WHT is worked out on the amount before VAT when you pay the bill, at the rule in force on the payment date, so it can change if the rules, the vendor's tax details or the company's *Small company for WHT* setting change. On a part-paid bill the preview is for what's left. Until your accountant has confirmed the WHT rules, the bill says "Rules aren't confirmed by an accountant yet."

**Vendor tax details**
On the vendor's page, **Tax details** shows whether they're in Nigeria, their state, whether they declared themselves a small company, and their tax ID. Click **Edit tax details** to change them (needs Finance edit).
- **Resident in Nigeria** (for a company, **Based in Nigeria**) and **State**: a person's WHT goes to the state they live in.
- **Declared a small company** (companies only) and **Declared on**, the day they declared it: from 1 Jan 2027, payments to them have no WHT while they have a TIN. These limits and dates follow the 2026 WHT Regulations as announced; until your accountant confirms the rules, the sheet says “Rules aren’t confirmed by an accountant yet.” Keep the declaration with their certificates. Your accountant decides who counts. Whether *your* company is a small company is a separate setting, **Small company for WHT** in Books settings.
- **Tax ID** for a person: their NIN (11 digits) or their 13-digit Tax ID. Click **Add**, **Replace** or **Remove**. The number is sealed when it's saved and shows at most its last 4 ("NIN ••••3921" on the vendor's page; "NIN on file" on approvals); nobody can read it back. Without a tax ID, WHT on their bills is doubled.
- A company's TIN is on its contact details: anyone who can edit vendors changes it in **Edit vendor**.

**Paying a bill**
Once the bank has paid the vendor, open the bill and click **Record payment** (or click **Pay** beside the bill in *Your queue* on Finance's Home: bills due this week or overdue). Pay all that's left or part of it; the sheet works out the WHT to keep back on each line at the payment date, doubled without a TIN, and shows what leaves the bank before you click **Pay**. The bill reads **Part paid** or **Paid**. A wrong payment is reversed with someone else's approval, never edited. See [Pay a bill and keep back WHT](pay-a-bill.md), [WHT on bill payments](wht-on-bill-payments.md) for the small-company exemptions and dates, and [Reverse a bill payment](reverse-a-bill-payment.md).

**Paying the WHT to the tax office**
The WHT kept back is owed to the NRS (due on the 21st of the next month) or the vendor's state tax office (on the 30th). Once you've paid it, record it on **Finance → Taxes**: one remittance a month for each tax office, with a credit note for each payment to email or download for the vendor. On the bill, the steps *WHT remitted* and *Credit note* are then done, and a payment whose WHT is remitted can't be reversed. See [Record a WHT remittance](remit-wht.md) and [Email and download WHT credit notes](wht-credit-notes.md).

**Find bills**
**Finance → Bills** opens on **To pay**: approved bills not yet paid in full, with when each is due ("Due 9 Jan 2027" or "12 days overdue") and, for a part-paid bill, what's left ("₦13.4m left"). The other chips are **Waiting for approval**, **Drafts**, **Paid** and **All**. Search by bill or invoice number. The **You owe** tile on the Finance overview shows what's due this week and overdue, with what's due later under it, and opens **To pay**. A purchase order's **Billed** tile shows what approved bills took from it, before VAT.

**Month locking**
Two checklist items come from bills: **Trade payables** (what the books say you owe each vendor against their approved bills) and **Goods received over 60 days ago** with no bill. A bill waiting for approval and dated in the month is listed too, as "BILL-0004 is waiting for approval and dated 28 Nov. If it's approved after the lock, its request expires and the bill goes back to draft." See [Lock a finished month](month-locking.md).

**Related**
- [Pay a bill and keep back WHT](pay-a-bill.md)
- [WHT on bill payments](wht-on-bill-payments.md)
- [Reverse a bill payment](reverse-a-bill-payment.md)
- [Record a WHT remittance](remit-wht.md)
- [Approve or reject a request](../getting-started/approve-or-reject-a-request.md)
- [Lock a finished month](month-locking.md)
- [Start your books](start-your-books.md)
- [See where the money stands](see-where-the-money-stands.md)
