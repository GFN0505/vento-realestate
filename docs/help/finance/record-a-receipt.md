# Record a receipt

When a buyer pays, record the money against their subscription. Vento Real Estate applies it to the oldest amounts due first, makes the sale active once the deposit is in (and KYC is verified), and emails the buyer their receipt.

**From the subscription**
1. Open the subscription (**Sales → Subscriptions**) and click **Record receipt** on the payment plan.
2. Type the **Amount**. It's always in the plan's currency.
3. Check **Received on** (today unless you change it), pick the **Method** and the account it came **Into**, and type the **Reference**: the bank narration, teller or POS slip number.
4. Under *Applied oldest due first* you'll see where the money goes: the deposit, then any charge due with it, then instalments. Anything beyond the whole balance is kept as the buyer's credit.
5. Click **Record ₦29,750,000.00 receipt**. You'll see "RCT-0031 · ₦29,750,000.00 recorded · emailed to Adaeze" with **Share** on a phone or **Download PDF** on a computer.

**From anywhere**
Press **Ctrl K** (or **⌘K** on a Mac), choose **Record receipt**, and find the subscription by the buyer's name, phone, unit or SUB number. **Record receipt** on **Finance → Receipts** does the same.

**Money in pounds, dollars or euros**
A plan in another currency needs the **FX rate**, where it came from and its date. The CBN rate your team added on **FX rates** for that day (or the 7 days before) is shown in one line, like "₦1,975/£ · CBN · Fri 30 Oct 2026"; with none, the last rate used, like "₦1,960/£ · CBN · 13 Dec 2026 · Last rate used, 7 Dec". Click **Edit** to change it, and add **Why?** if you like (it's saved in the receipt's note). A rate you change is marked **Edited**, with how far it is from the CBN rate ("differs from CBN by 2.1%"); **Use CBN rate** puts it back. See [Keep FX rates and revalue foreign balances](fx-rates-and-revaluation.md). The naira amount shows under the amount as you type. The button shows both amounts: **Record £12,600.00 (≈ ₦24,696,000) receipt**.

**After you record**
The message also says what changed: "SUB-0142 is now active.", "Deposit received. Waiting for KYC verification." when the buyer's KYC isn't verified yet, or "Credit ₦5,600,000.00 kept." when they paid more than the plan. The credit also shows on the payment plan.

**If something's not right**
- *The amount box says "Use one decimal point, like 1,000,000.50":* type amounts with commas for thousands (or none) and a point for kobo or cents, at most 2 decimal places.
- *Same reference and amount as another receipt:* the sheet names it. Click **Open RCT-0029** to check, or **Record anyway** if it really is a second payment.
- *Someone else recorded on this subscription while you were typing:* the preview updates. Check it, then record again; what you typed stays.
- *No signal:* nothing is lost. Record it when you're back online. If the signal dropped just as you clicked, click again: the money is recorded only once.
- *The email didn't go:* share the receipt from the message or from the receipt itself.
- Record cheques only once the bank has cleared them.

**Cash at the limit**
Cash of ₦5,000,000 or more from a person (₦10,000,000 from a company) is held for AML review, and so is smaller cash that takes the buyer's cash that day past the limit, or foreign money at a rate far from the sale's. The sheet tells you before you record, and the button reads **Record and hold for review**. The money counts on what the buyer has paid at once, but no receipt goes out until someone else clears it. See [Clear held cash](clear-held-cash.md).

**Who can record**
People whose role can create in Finance.

**Related**
- [Reverse a receipt](reverse-a-receipt.md)
- [Clear held cash](clear-held-cash.md)
- [Set up payment plans](set-up-payment-plans.md)
