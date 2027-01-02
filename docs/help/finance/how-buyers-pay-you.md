# How buyers pay you

Buyers pay into your company's bank account first. Every new letter of offer, statement and reminder shows the account, the exact amount to send and the buyer's payment reference, such as **SUB0142G**, to put in the transfer's narration. Card payments through Paystack are an extra, never the only way.

**What buyers are told**
- *Amount to send*: everything due on that day (anything overdue plus what falls due that day), or the next instalment when nothing is due yet.
- *Bank account*: your company's accounts in the sale's currency with **Shown on letters and reminders** on, oldest first. A foreign-currency sale shows the account in its own currency.
- *Payment reference*: the sale number and a check letter. The letter catches a mistyped or swapped digit, so the money isn't matched to a neighbour's sale.

With no account shown in the sale's currency, documents say "Payment details will follow from our finance team." and the payment page says "Victoria Gardens Dev. Ltd will send you the bank details. Please don't pay until you have them.", with a button to message you on WhatsApp or call you when your contact details have one. Add one in **Finance → Bank accounts** (see [Add the accounts buyers pay into](add-bank-accounts.md)).

**The payment page** (early access)
Each sale has one payment link. New statements print it as "Pay online: realestate.ventoerp.com/pay/…" and new reminders as "Or pay online: …". To send it yourself, open the sale and click **Copy payment link** under *Payment page*.

The page shows your brand, the sale and unit, and "Due now" (or "Next due 5 Feb 2027" when nothing is due yet) with the amount to send. Under **Pay into our bank account** the buyer sees the bank, account name, account number, payment reference and amount, each with **Copy**, and "Put the reference in the narration, so we can find your payment." With several accounts the heading is **Pay into one of our bank accounts** and each account is headed by its bank; a sale in pounds reads **Send British pounds (GBP) to our bank account**. When your company takes cards through Paystack, card payment is under **Other ways to pay** (see [Get paid through Paystack](paystack-payments.md)).

The page never shows the buyer's name, email or phone, or the number of their own Paystack account (it's named after them). When they have one, the page says "If your statement shows your own account number, you can pay into that too." Their statements and reminders show that account.

The page works without Paystack: a company that isn't connected, a buyer with no email, or a sale in dollars, pounds or euros still gets it, with the bank account only. A sale that no longer takes payments, or a company that's archived, gets a page that only says the link is no longer available.

**When your bank details change**
The page keeps a copy of the bank details each link has shown. If they differ from the ones that link showed the first time, the page says "These bank details changed on 3 Jan 2027. If you didn't expect this, contact Victoria Gardens Dev. Ltd before you pay." The date is the day that link first showed the new details, not the day you changed the account, so a buyer holding an older letter checks before sending. The page only changes once the Owner approves the new details (see [Add the accounts buyers pay into](add-bank-accounts.md)), and owners are emailed when it's asked and when it's approved.

**When Paystack doesn't answer**
If a buyer presses **Pay** and Paystack doesn't answer within 8 seconds, or refuses, the page comes back with "Paystack isn't answering. If your card was charged, don't pay again. We're checking. If it wasn't, pay into our bank account below." above your bank account and the amount to send, and a **Try card again** link. Vento Real Estate keeps checking that card payment with Paystack, so nothing is lost if it went through.

**When a buyer says they've sent it** (early access)
Under the bank details the page has **I've sent it**. The buyer types the amount (filled in with the amount to send), the day they sent it (today, or up to 30 days back) and, if they like, their bank's reference, then presses **Confirm I've sent it**. The page thanks them, "Thank you. We've told Victoria Gardens Dev. Ltd. They'll check their bank account and email your receipt.", and lists what they've told you and you haven't checked yet ("You told us about ₦2,479,167.00 on 30 Dec 2026."). It never says the money is paid: only your bank account does. The page keeps the bank details it showed them, and notes it if yours changed before they pressed.

Pressing it twice for the same amount and day counts once. Buyers who split a transfer to fit their bank's daily limit can tell you about each part. Up to 5 from the last 3 days can wait on a sale (20 in all), and a link takes at most 10 an hour.

Finance's Home shows "2 transfers to check", and people who record receipts for that company get one email for the sale that day. Look in the bank account. When the money is there, record the receipt from the notice, ticking that you've seen it in the bank; record the amount you see, even if the buyer typed another. If you record a bank or foreign transfer another way (**Record receipt**, or a bank statement line's **Confirm** or **Match**), the buyer's notice for that amount closes by itself, so the money is never recorded twice. Cash, POS, cheques and money that came through Paystack don't close a notice.

If nothing has arrived, mark it **Not in the bank** and pick a reason: *Not in our account yet*, *The amount we received differs*, *Ask for the bank's receipt* or *The date doesn't match*. The buyer is emailed "Victoria Gardens Dev. Ltd hasn't seen your transfer of ₦2,479,167.00 yet" with that reason's own words (at most twice a day for one sale). Your note, if you add one, stays with Finance. If the money turns up later, record the receipt from the notice all the same. If a receipt that answered a notice is reversed as the wrong sale, the wrong amount or another reason, the notice waits again.

A notice waiting more than 3 days is flagged. Reminders still go out while a notice waits, adding "Already sent it? You can ignore this." for the first 3 days.

**A bank receipt with the notice** (early access, off until uploads are checked for viruses)
Where it's turned on, the buyer can attach their bank's receipt to **I've sent it**: a photo (JPG or PNG) or a PDF, up to 5 MB. Location data in a photo is removed before it's kept. If they've already told you about the transfer, pressing it again for the same amount and day adds the file. You can download it from the notice; it never opens inside Vento Real Estate, and every download is recorded. It is deleted 90 days after you record the receipt or mark it not in the bank (or 180 days after the buyer sent it, if nobody checked): the receipt is the record, the file only helps you find the money. Turning attaching off stops new files only: ones already sent can still be downloaded until then. The file never confirms anything by itself: only your bank account does.

**Paid twice?**
If a buyer pays the same amount twice, once through Paystack (card or their own account) and once into your bank account, paid within 7 days of each other (by the day the money arrived, not the day it was matched), or Paystack's payment arrives while their *I've sent it* for that amount is still waiting, Home shows "1 sale may have been paid twice". Both payments are kept; the second is credit on the sale, and nothing is refunded. Check what happened and say so: the buyer paid twice (the credit stays on the sale), one payment was recorded twice (reverse the wrong receipt), or something else, with a note.

**Recording what arrives**
A transfer into your bank account becomes a receipt when Finance records it (**Record receipt**) or confirms it from an imported bank statement. A statement line with the payment reference (SUB0142G, or the plain sale number SUB-0142) and the amount due is proposed as *Exact*, and a person confirms it with one click (see [Match a bank statement](match-bank-statement.md)). Payments through Paystack become receipts by themselves.

**Related**
- [Check transfers buyers tell you about](transfers-to-check.md)
- [Record a receipt](record-a-receipt.md)
- [Statement of account](statement-of-account.md)
- [Turn on automatic reminders](turn-on-automatic-reminders.md)
