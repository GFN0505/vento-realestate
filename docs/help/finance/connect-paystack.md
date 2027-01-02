# Connect Paystack

Each company connects its own Paystack account, so buyers get their own bank account number for transfers. You paste the company's secret key and test it; the Owner approves. Paystack is in early access.

**Connect a company**
1. Go to **Settings → Integrations** (or ⌘K **Connect Paystack**). There's one Paystack card per company. You need Finance edit.
2. On the company's card, click **Connect Paystack**.
3. In Paystack, open **Settings → API Keys & Webhooks** and copy the **secret key** (it starts with `sk_live_` or `sk_test_`). Paste it into *Secret key*. The public key isn't needed.
4. Check *Settles to*, the company's naira bank account Paystack pays out into. Add one under **Bank accounts** first if there's none.
5. Click **Test connection**. In a few seconds: "Live key ••••a91c works. Buyers can get their own accounts at Wema Bank. 212 buyers with open naira sales will get one."
6. Click **Send for approval**, say why, and send. The card reads "Waiting for approval by Olumide Bankole", with **Cancel request**.
7. Click **Copy** beside the card's **webhook address** and paste it into Paystack → **Settings → API Keys & Webhooks** as the Live (or Test) Webhook URL. That's how Paystack tells Vento Real Estate about payments.

The key is checked with Paystack before it's kept, is stored encrypted, and only ever shows as "key ••••a91c".

**Approve it**
The Owner opens *Connect Paystack · Victoria Gardens Dev. Ltd* in **Approvals**, clicks **Approve connection** and confirms "Our buyers have been told their name, email and phone go to Paystack to give them their own payment account." Neither the person who asked nor the person who tested the key can approve it. A company's only owner confirms the same line and connects at once. It needs the *Connect or change Paystack* approval rule (the Owner by default); without one, nothing is sent.

Once approved, the card reads **Connected**, the company gets a *Paystack · Victoria Gardens Dev. Ltd* account on **Bank accounts** (never on letters, never offered for receipts or bill payments), and buyers with open naira sales get their own account within minutes.

**If the test fails**
- "Paystack didn't accept this key. Copy it again from Paystack → Settings → API Keys & Webhooks."
- "Paystack didn't answer. Try again in a minute." Your key stays in the field.
- "This key is already connected for Vento Homes Ltd." Each company connects its own Paystack account.
- "Paystack hasn't turned on dedicated virtual accounts for this business." It can still connect; buyers get accounts once Paystack turns them on.
- "Paystack allows 1,000 virtual accounts per business unless you ask them for more." Ask Paystack support before connecting.

**Change keys or where Paystack settles**
On a connected card, open ⋯:
- **Change keys** takes a new secret key, tested and approved the same way. "Same Paystack account: buyers keep their accounts." A different Paystack account (or test to live) gives buyers new numbers on new documents; letters already sent show the old ones.
- **Change settlement account** picks another naira account, approved the same way.

*Webhooks* on the card reads "Last event 2 min ago". "No events from Paystack in 24 hours. Check the webhook address in Paystack." means the address in Paystack needs checking.

**Disconnect**
⋯ **Disconnect** → **Disconnect Paystack**. New buyers stop getting their own account, and new letters and statements stop showing them. Accounts buyers already have keep working. **Connect again** starts over.

**Paused by Vento Real Estate**
Rarely, Vento Real Estate pauses Paystack, for every company (when Paystack itself has a problem) or for one of yours. The card then shows an amber **Paused** badge and *Paused by Vento Real Estate* with a short note and since when; when it's one of your companies, its owners get an email too, and it's in the audit trail. While paused, card payments and new buyer accounts through Paystack stop. Buyers see your bank account on the payment page, letters and statements, and bank transfers keep working. Payments already on their way through Paystack, such as a transfer into a buyer's own account, are still recorded as receipts. A buyer who presses Pay on a page opened earlier is told "Card payments aren't available right now" and nothing is charged. On a sale, your team still sees the buyer's own account, marked "Paused by Vento Real Estate — not on letters or the payment page", because money sent to it is still recorded. **Buyers' accounts** doesn't offer **Try again** while paused: accounts are set up once it's turned back on. You can still connect or change keys. Reconnecting doesn't lift a pause; Vento Real Estate turns Paystack back on, and the note goes away.

**If the card needs attention**
A rose banner says what Paystack refused. "Paystack refused the key on 3 Jan 2027. Change keys." opens **Change keys**; otherwise fix what it says and click **Try again**.

**Related**
- [Give buyers their own account for transfers](buyer-virtual-accounts.md)
- [Add the accounts buyers pay into](add-bank-accounts.md)
- [Set approval rules](../getting-started/set-approval-rules.md)
- [Approve or reject a request](../getting-started/approve-or-reject-a-request.md)
