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
Each sale gets one payment link, printed as "Pay by card: realestate.ventoerp.com/pay/…" on new statements and reminders. To send it yourself, open the sale and click **Copy payment link** under *Pay by card*, then paste it into WhatsApp or an email.

The buyer sees your company's brand, the sale and what's due now, and can change the amount: at least ₦100.00 (or the whole balance when less is left) and at most what's left on the sale. They pay at Paystack and come back to "Payment received", with their receipt number. If less than ₦50.00 is left, Paystack can't take it by card, so the page shows your bank details only.

A sale shows no payment link when it isn't in naira, no longer takes payments, the buyer has no email, or the company isn't connected. Finance sees why under *Pay by card* ("No email for Adaeze Okonkwo, so card links can't be sent.").

**Anything Vento Real Estate can't place for certain**
A payment into an account that isn't a buyer's, a card payment not started from a payment link, or a payment for a sale that has ended is never guessed. It waits in *Unmatched money in* with the reason.

**Related**
- [See money Vento Real Estate couldn't match](unmatched-money-in.md)
- [Give buyers their own account for transfers](buyer-virtual-accounts.md)
- [Send a statement of account](statement-of-account.md)
- [Reverse a receipt](reverse-a-receipt.md)
