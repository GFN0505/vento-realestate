# WHT on bill payments

When you record a bill payment, WHT is worked out line by line on the amount before VAT, at each line's WHT category and the rule in force on the payment date. Here is when it changes, when it's nil, and when the sheet won't pay.

**No TIN**
Without the vendor's TIN (for a person, their NIN or Tax ID), WHT is doubled, and the sheet says so in amber: "No TIN: WHT doubled. Add Lagos Roofing Co.'s TIN to withhold 2%." **Add their tax ID** opens the vendor's tax details. A person's NIN or Tax ID is added there; a company's TIN is changed in **Edit vendor**. Open the sheet again afterwards.

**Small companies: two exemptions**
Both need the vendor's TIN or tax ID on file. Your accountant decides who qualifies, and each payment keeps what applied on its day.
- **Your company is a small company.** With **Small company for WHT** on in the company's Books settings, a payment has no WHT while the company's payments to that vendor this month, counted before VAT, stay within the limit (lines with WHT category None count too): ₦2,000,000 a month to 31 Dec 2026, ₦8,000,000 from 1 Jan 2027. These limits and dates follow the 2026 WHT Regulations as announced; until your accountant confirms the rules, the sheet says “Rules aren’t confirmed by an accountant yet.” The sheet says "Victoria Gardens Dev. Ltd is a small company: no WHT while this month's payments to BUA Distributors Ltd stay within ₦8,000,000.00 (₦1,200,000.00 so far)." The payment that takes the month past the limit carries WHT in full, and so do later ones that month.
- **The vendor declared itself a small company.** From 1 Jan 2027, payments to a vendor company that has declared itself a small company have no WHT, from the day it declared. These limits and dates follow the 2026 WHT Regulations as announced; until your accountant confirms the rules, the sheet says “Rules aren’t confirmed by an accountant yet.” Record it on the vendor's page: **Edit tax details** → **Declared a small company** and **Declared on** (Finance edit; companies only). Keep the declaration with the vendor's certificates.

Lines with the WHT category **None** have no WHT.

**Turn on Small company for WHT**
Open **Finance → Accounting → Books settings**, pick the company, turn on **Small company for WHT** and click **Save** (needs Accounting edit; the change is in the audit log). Your accountant checks each year; Vento Real Estate doesn't work out turnover. A change applies to payments recorded from then on: payments already recorded keep what they used (reverse one and record it again if it must change).

**Who receives it**
The NRS, for a company in Nigeria and any vendor outside Nigeria; the state tax office where a person lives, for a person in Nigeria ("to Ogun State IRS"). If WHT is due and their state isn't on their tax details, the payment waits: "Add Ade Okafor's state of residence first. WHT from a person goes to their state's tax office."

Once you've paid it to the tax office, record the remittance on **Finance → Taxes**, where each tax office has its own card and due date, and email the vendor their credit note. See [Record a WHT remittance](remit-wht.md).

**When the sheet won't pay**
- **Books not started or today locked:** Record payment is refused until the company's books have started ("Start Victoria Gardens Dev. Ltd's books first."), and while today is in a locked month.
- **No WHT rule for the day:** "No WHT rate for building construction on 5 Jan 2027. Ask Vento Real Estate support." A payment never goes through at 0%.
- **A void is waiting:** "A void of BILL-0001 is waiting for approval. It can't be paid until the void is rejected or cancelled."
- **More than is left:** "Only ₦13,437,500.00 is left to pay on BILL-0002."
- **Someone paid it meanwhile:** "BILL-0002 changed since you opened it. Check the amount and pay again." If your connection drops, try again: the same payment is never recorded twice.
- **More than the books show** in the account: an amber line, but you can still pay.

**Dates and locked months**
**Paid on** can't be after today, before the day the bill was booked ("Date it on or after 3 Dec 2026, when BILL-0001 was booked."), in a locked month, or on or before the day the company's books start. What you typed stays when a date is refused.

**Related**
- [Pay a bill and keep back WHT](pay-a-bill.md)
- [Reverse a bill payment](reverse-a-bill-payment.md)
- [Record a WHT remittance](remit-wht.md)
- [Start your books](start-your-books.md)
