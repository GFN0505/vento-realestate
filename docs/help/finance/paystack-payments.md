# Get paid through Paystack

Once a company is connected to Paystack, buyers' transfers into their own account and card payments from a payment link become receipts by themselves, usually within a minute. Nobody at your company records them. Paystack is in early access.

**How a payment becomes a receipt**
1. The buyer transfers to their own account ("Pay by transfer · Wema Bank · 9930000737 · VICTORIA GARDENS/ADAEZE OKONKWO"), or pays by card from the link on their statement or reminder.
2. Paystack tells Vento Real Estate, and Vento Real Estate checks the payment with Paystack before anything is recorded.
3. A receipt is recorded on the buyer's sale into *Paystack · Victoria Gardens Dev. Ltd*, filled oldest due first, and the buyer is emailed the receipt PDF.

The receipt says **Recorded by Paystack**, and its page shows "From Paystack", how it was paid (*Channel*: "Transfer to a dedicated account", "Card", "Bank transfer" or "USSD") and the Paystack reference with **Copy**. It lists on the sale page, Receipts and the overview like any other receipt.

**Don't record these by hand**
Never record a transfer into a buyer's own Paystack account with **Record receipt**: it becomes a receipt by itself, and recording it too would count the money twice. If one seems missing, use **Check for a missed transfer**.

**When a buyer says "I paid but there's no receipt"**
1. Open the sale. In *Payments*, click **⋯** next to *Pay by transfer*.
2. Click **Check for a missed transfer**, pick the day they paid (today is filled in) and click **Ask Paystack**.
3. You'll read "Found it: RCT-0211 recorded." if the payment had already reached Vento Real Estate, or "Paystack is checking. A transfer it finds becomes a receipt within a few minutes."

Paystack can be asked once every 10 minutes for each buyer ("Try again at 14:32."). It needs a role that can create in Finance.

**When Paystack doesn't answer**
Each payment is checked again for about 2 hours. If Paystack still hasn't answered, the company's Paystack card on **Settings → Integrations** reads "2 payments couldn't be checked with Paystack". Click **Try again** to check them now. Nothing is lost while they wait. The card also shows *Payments*: "Last receipt 2 min ago", or "No payments yet".

**Money that reaches two sales**
A transfer into a buyer's own account fills what's owed across all their open naira sales in that company, oldest due first. Each sale it reaches gets its own receipt, and they share one Paystack reference: Emeka's ₦30,000,000 can be RCT-0208 on SUB-0150 and RCT-0209 on SUB-0161. What's left after everything owed is credit on the last sale reached.

**Card payments from a payment link**
Each sale gets one payment link, printed as "Pay by card: realestate.ventoerp.com/pay/…" on new statements and reminders. To send it yourself, open the sale and click **Copy payment link** under *Pay by card*, then paste it into WhatsApp or an email. With the payment page on (early access), the link leads with your bank account and offers the card under *Other ways to pay*: see [How buyers pay you](how-buyers-pay-you.md).

The buyer sees your company's brand, the sale and what's due now, and can change the amount: at least ₦100.00 (or the whole balance when less is left) and at most what's left on the sale. They pay at Paystack and come back to "Payment received", with their receipt number. If less than ₦50.00 is left, Paystack can't take it by card, so the page shows your bank details only.

A sale shows no payment link when it isn't in naira, no longer takes payments, the buyer has no email, or the company isn't connected. Finance sees why under *Pay by card* ("No email for Adaeze Okonkwo, so card links can't be sent.").

**Paystack's fees and payouts**
Paystack keeps buyers' money for a day or so, then pays it out to the bank account the company's card shows under *Settles to*, less its fee. Vento Real Estate posts both by itself:
- **The fee**, once for each payment: what the fee costs your company (Paystack's fee less anything the buyer paid towards it) goes to *Payment processing fees*, VAT included.
- **The payout** (a *settlement*): Vento Real Estate reads Paystack's settlements every morning from 06:00, checks each against the payments it covers, and posts exactly what Paystack paid into the bank.

The card's *Settlements* line reads "Last settlement 31 Dec · ₦2,625,167.00 · adds up". Click **Show** to see every settlement: the day, what Paystack paid, how many payments, the bank it reached and its journal entry. To read them now instead of waiting for the morning, click **Read settlements now** (once every 10 minutes). Paystack usually pays out the next working day.

A payment in a settlement that Vento Real Estate hadn't heard of is checked with Paystack first, so it becomes a receipt or waits in *Unmatched money in* like any other.

**When a settlement doesn't add up**
If Paystack paid less or more than its payments less their fees, took a deduction (a refund or chargeback), listed a payment it couldn't confirm, or paid in another currency, the card turns rose: "Settlement on 14 Jan 2027 is ₦2,000.00 short of its payments. Check it in Paystack." Vento Real Estate still posts what really reached the bank, and never covers the difference: it stays on the company's Paystack clearing account, and the month-end checklist's *Paystack clearing* item shows it.
1. Click **Show** on the card. The settlements open on **Flagged**.
2. Check the settlement in your Paystack dashboard.
3. Click **Mark explained**, write what you found ("Paystack held ₦2,000 for a chargeback; ticket 4471.") and click **Mark explained**.

The card stops flagging it, and it moves out of **Flagged** (it stays under **All** with who explained it and why). Explaining doesn't change the books: ask your accountant to post a journal for the difference, or reverse the receipt it belongs to, and *Paystack clearing* on the checklist is done once the account is right again. Settlements in another currency are kept but not posted. If the card says "Paystack's settlements couldn't be read since 2 Jan 2027", click **Read settlements now**; nothing is lost while it waits, as the next read goes back 7 days.

**Change *Settles to* in both places**
Paystack doesn't tell Vento Real Estate which bank it pays out to, so settlements post to the account on the card. If you change your settlement bank in Paystack's dashboard, change it on the card too (**⋯ → Change settlement account**) at the same time, or payouts will post to the wrong bank account.

**Starting your books with Paystack money on the way**
If Paystack was holding money not yet paid out on the day your books start, type that amount in the opening balances on the company's Paystack account (*1180-01 Paystack · Victoria Gardens Dev. Ltd*, under Paystack clearing). Otherwise *Paystack clearing* on the checklist differs by it. See [Start your books](start-your-books.md).

**Anything Vento Real Estate can't place for certain**
A payment into an account that isn't a buyer's, a card payment not started from a payment link, or a payment for a sale that has ended is never guessed. It waits in *Unmatched money in* with the reason, where Finance matches it to a sale in a few clicks.

**Related**
- [Match money Vento Real Estate couldn't place](unmatched-money-in.md)
- [Lock a finished month](month-locking.md)
- [Give buyers their own account for transfers](buyer-virtual-accounts.md)
- [Send a statement of account](statement-of-account.md)
- [Reverse a receipt](reverse-a-receipt.md)
